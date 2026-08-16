import { db } from '../db.js';
import type { Document, DocumentVersion, DocumentVersionSource } from '../types.js';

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

function loadDocRow(docId: number): Document | undefined {
  return db.prepare('SELECT * FROM documents WHERE id = ?').get(docId) as Document | undefined;
}

/** Délivre un document généré : statut delivered, dates de délivrance et d'expiration. */
export function deliverDocument(docId: number, validityDays?: number | null): Document {
  const doc = loadDocRow(docId);
  if (!doc) throw new Error('Document introuvable');
  assertTransition(doc.status, 'delivered');
  const now = new Date();
  const days = validityDays && validityDays > 0 ? validityDays : DEFAULT_VALIDITY_DAYS;
  const expires = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  db.prepare(
    `UPDATE documents SET status = 'delivered', delivered_at = ?, expires_at = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(toIso(now), toIso(expires), docId);
  return loadDocRow(docId)!;
}

/** Archive un document (statut terminal) : sorti du cycle actif, historique conservé. */
export function archiveDocument(docId: number): Document {
  const doc = loadDocRow(docId);
  if (!doc) throw new Error('Document introuvable');
  assertTransition(doc.status, 'archived');
  db.prepare(`UPDATE documents SET status = 'archived', archived_at = ?, updated_at = datetime('now') WHERE id = ?`).run(
    toIso(new Date()),
    docId
  );
  return loadDocRow(docId)!;
}

/**
 * Enregistre une version après génération / modification / renouvellement / restauration.
 * La version N est l'instantané du contenu produit à la N-ième mutation :
 *   version 0 = brouillon sans contenu (aucun instantané), 1re génération → version 1, etc.
 */
export function recordVersion(
  docId: number,
  source: DocumentVersionSource,
  content: string | null,
  conformityScore: number | null,
  formatVariantId: number | null
): { version: number } {
  const doc = loadDocRow(docId);
  if (!doc) throw new Error('Document introuvable');
  const next = doc.version + 1;
  db.prepare(
    `INSERT INTO document_versions (document_id, version, content, conformity_score, format_variant_id, source) VALUES (?,?,?,?,?,?)`
  ).run(docId, next, content, conformityScore, formatVariantId, source);
  db.prepare('UPDATE documents SET version = ?, updated_at = datetime(\'now\') WHERE id = ?').run(next, docId);
  return { version: next };
}

/** Historique des versions d'un document, de la plus récente à la plus ancienne. */
export function listVersions(docId: number): DocumentVersion[] {
  return db
    .prepare('SELECT * FROM document_versions WHERE document_id = ? ORDER BY version DESC')
    .all(docId) as DocumentVersion[];
}

/** Restaure le contenu d'une version antérieure : nouvelle version 'restore' avec le contenu restauré. */
export function restoreVersion(docId: number, version: number): Document {
  const target = db
    .prepare('SELECT * FROM document_versions WHERE document_id = ? AND version = ?')
    .get(docId, version) as DocumentVersion | undefined;
  if (!target) throw new Error('Version introuvable');
  const doc = loadDocRow(docId);
  if (!doc) throw new Error('Document introuvable');
  if (doc.status === 'archived') throw new Error('Un document archivé ne peut pas être restauré');
  // La version restaurée redevient le contenu courant ; la conformité suit le contenu restauré.
  db.prepare(
    'UPDATE documents SET content = ?, conformity_score = ?, format_variant_id = ?, updated_at = datetime(\'now\') WHERE id = ?'
  ).run(target.content, target.conformity_score, target.format_variant_id, docId);
  recordVersion(docId, 'restore', target.content, target.conformity_score, target.format_variant_id);
  return loadDocRow(docId)!;
}

/** Jours restants avant expiration d'un document délivré (négatif = expiré, null = sans expiration). */
export function daysUntilExpiry(doc: Pick<Document, 'expires_at'>): number | null {
  if (!doc.expires_at) return null;
  const ms = new Date(doc.expires_at).getTime() - Date.now();
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

/** Documents actifs (délivrés ou renouvelés) dont l'expiration arrive dans `withinDays` jours (inclus). */
export function expiringDocuments(withinDays: number): Document[] {
  const threshold = new Date(Date.now() + withinDays * 24 * 60 * 60 * 1000).toISOString();
  return db
    .prepare(
      `SELECT * FROM documents
       WHERE status IN ('delivered', 'renewed') AND expires_at IS NOT NULL AND expires_at <= ?
       ORDER BY expires_at ASC`
    )
    .all(threshold) as Document[];
}

/** Documents actifs déjà expirés. */
export function expiredDocuments(): Document[] {
  return expiringDocuments(0);
}
