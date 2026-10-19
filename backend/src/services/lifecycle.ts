import { db } from '../db.js';
import type { Document, DocumentVersion, DocumentVersionSource } from '../types.js';
import { documents, documentVersions } from '../schema.js';
import { eq, and, gte, lte, desc, or, isNotNull } from 'drizzle-orm';

export type DocumentStatus = Document['status'];

/**
 * Transitions de statut autorisées du cycle de vie (B3).
 * RÈGLES verrouillées dans le code — jamais configurables.
 *   draft/generated/delivered/renewed/error → generating (génération ou renouvellement)
 *   generating → generated | error
 *   generated → delivered (délivrance)
 *   delivered → renewed (renouvellement, via generating)
 *   generated/delivered/renewed → archived (archivage, terminal)
 */
const TRANSITIONS: Record<DocumentStatus, DocumentStatus[]> = {
  draft: ['generating'],
  generating: ['generated', 'error'],
  generated: ['generating', 'delivered', 'archived'],
  delivered: ['generating', 'archived'],
  renewed: ['generating', 'archived'],
  archived: [],
  error: ['generating'],
};

export function canTransition(from: DocumentStatus, to: DocumentStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTransition(from: DocumentStatus, to: DocumentStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Transition de statut invalide : ${from} → ${to}`);
  }
}

/** Durée de validité par défaut (jours) appliquée à la délivrance, si aucun délai fourni. */
export const DEFAULT_VALIDITY_DAYS = 90;

function toIso(d: Date): string {
  return d.toISOString();
}

async function loadDocRow(docId: number): Promise<Document | undefined> {
  const row = await db.select().from(documents).where(eq(documents.id, docId)).limit(1);
  return row[0] as unknown as Document | undefined;
}

/** Délivre un document généré : statut delivered, dates de délivrance et d'expiration. */
export async function deliverDocument(docId: number, validityDays?: number | null): Promise<Document> {
  const doc = await loadDocRow(docId);
  if (!doc) throw new Error('Document introuvable');
  assertTransition(doc.status, 'delivered');
  const now = new Date();
  const days = validityDays && validityDays > 0 ? validityDays : DEFAULT_VALIDITY_DAYS;
  const expires = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  await db.update(documents)
    .set({ status: 'delivered', delivered_at: now, expires_at: expires, updated_at: now })
    .where(eq(documents.id, docId));
  const updated = await loadDocRow(docId);
  if (!updated) throw new Error('Document introuvable après délivrance');
  return updated;
}

/** Archive un document (statut terminal) : sorti du cycle actif, historique conservé. */
export async function archiveDocument(docId: number): Promise<Document> {
  const doc = await loadDocRow(docId);
  if (!doc) throw new Error('Document introuvable');
  assertTransition(doc.status, 'archived');
  await db.update(documents)
    .set({ status: 'archived', archived_at: new Date(), updated_at: new Date() })
    .where(eq(documents.id, docId));
  const updated = await loadDocRow(docId);
  if (!updated) throw new Error('Document introuvable après archivage');
  return updated;
}

/**
 * Enregistre une version après génération / modification / renouvellement / restauration.
 * La version N est l'instantané du contenu produit à la N-ième mutation :
 *   version 0 = brouillon sans contenu (aucun instantané), 1re génération → version 1, etc.
 */
export async function recordVersion(
  docId: number,
  source: DocumentVersionSource,
  content: string | null,
  conformityScore: number | null,
  formatVariantId: number | null
): Promise<{ version: number }> {
  const doc = await loadDocRow(docId);
  if (!doc) throw new Error('Document introuvable');
  const next = doc.version + 1;
  await db.insert(documentVersions).values({
    document_id: docId,
    version: next,
    content,
    conformity_score: conformityScore,
    format_variant_id: formatVariantId,
    source,
  });
  await db.update(documents).set({ version: next, updated_at: new Date() }).where(eq(documents.id, docId));
  return { version: next };
}

/** Historique des versions d'un document, de la plus récente à la plus ancienne. */
export async function listVersions(docId: number): Promise<DocumentVersion[]> {
  const rows = await db.select().from(documentVersions).where(eq(documentVersions.document_id, docId)).orderBy(desc(documentVersions.version));
  return rows as unknown as DocumentVersion[];
}

/** Restaure le contenu d'une version antérieure : nouvelle version 'restore' avec le contenu restauré. */
export async function restoreVersion(docId: number, version: number): Promise<Document> {
  const target = await db.select().from(documentVersions).where(and(eq(documentVersions.document_id, docId), eq(documentVersions.version, version))).limit(1);
  if (!target[0]) throw new Error('Version introuvable');
  const doc = await loadDocRow(docId);
  if (!doc) throw new Error('Document introuvable');
  if (doc.status === 'archived') throw new Error('Un document archivé ne peut pas être restauré');
  // La version restaurée redevient le contenu courant ; la conformité suit le contenu restauré.
  await db.update(documents)
    .set({ content: target[0].content, conformity_score: target[0].conformity_score, format_variant_id: target[0].format_variant_id, updated_at: new Date() })
    .where(eq(documents.id, docId));
  await recordVersion(docId, 'restore', target[0].content, target[0].conformity_score, target[0].format_variant_id);
  const updated = await loadDocRow(docId);
  if (!updated) throw new Error('Document introuvable après restauration');
  return updated;
}

/** Jours restants avant expiration d'un document délivré (négatif = expiré, null = sans expiration). */
export function daysUntilExpiry(doc: Pick<Document, 'expires_at'>): number | null {
  if (!doc.expires_at) return null;
  const ms = new Date(doc.expires_at).getTime() - Date.now();
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

/** Documents actifs (délivrés ou renouvelés) dont l'expiration arrive dans `withinDays` jours (inclus). */
export async function expiringDocuments(withinDays: number): Promise<Document[]> {
  const threshold = new Date(Date.now() + withinDays * 24 * 60 * 60 * 1000).toISOString();
  const rows = await db.select().from(documents)
    .where(and(
      or(eq(documents.status, 'delivered'), eq(documents.status, 'renewed')),
      isNotNull(documents.expires_at),
      lte(documents.expires_at, new Date(threshold))
    ))
    .orderBy(documents.expires_at);
  return rows as unknown as Document[];
}

/** Documents actifs déjà expirés. */
export async function expiredDocuments(): Promise<Document[]> {
  return expiringDocuments(0);
}
