import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import type { DocumentType } from '../types.js';
import { getSettings, getSetting } from '../services/settings.js';
import { hasSufficientCredits, debitUser, debitUserAtomic, refundUser } from '../services/credits.js';
import { mergeProfileFromDocument } from '../services/profile.js';
import { runAgentPipeline, extractTitle, type GenerationContext } from '../services/generator.js';
import { runRework, ReworkRefusedError, REWORK_MIN_INSTRUCTION, REWORK_MAX_INSTRUCTION } from '../services/rework.js';
import { applyReworkSanction } from '../services/sanctions.js';
import { applyDocumentConformity, resolveFormatVariant, storedConformityDetail } from '../services/conformity.js';
import { recordVersion, listVersions, restoreVersion, deliverDocument, archiveDocument, daysUntilExpiry } from '../services/lifecycle.js';
import { createDelivery, latestDelivery, recordFeedback, FeedbackError } from '../services/acceptance.js';
import { REJECTION_REASONS } from '../types.js';
import { toMarkdown, toHtml, toDocxBuffer, toPdfBuffer } from '../services/export.js';
import { normalizeTemplateConfig } from '../services/templateConfig.js';
import { logAudit, extractIp } from '../services/audit.js';
import { documents, documentTypes, users, reworkRefusals } from '../schema.js';
import { eq, ne, desc, and } from 'drizzle-orm';

const router = Router();

async function getDocType(id: number): Promise<DocumentType | null> {
  const row = await db.select().from(documentTypes).where(eq(documentTypes.id, id)).limit(1);
  if (!row[0]) return null;
  return {
    ...row[0],
    regions: typeof row[0].regions === 'string' ? JSON.parse(row[0].regions) : row[0].regions,
    countries: typeof row[0].countries === 'string' ? JSON.parse(row[0].countries) : row[0].countries,
    fields: typeof row[0].fields === 'string' ? JSON.parse(row[0].fields) : row[0].fields,
    template_config: normalizeTemplateConfig(typeof row[0].template_config === 'string' ? JSON.parse(row[0].template_config ?? '{}') : row[0].template_config ?? {}, row[0].template),
  } as unknown as DocumentType;
}

async function loadDoc(docId: number, userId: number): Promise<any> {
  const row = await db.select().from(documents).where(and(eq(documents.id, docId), eq(documents.user_id, userId))).limit(1);
  if (!row[0]) return null;
  return { ...row[0], data: typeof row[0].data === 'string' ? JSON.parse(row[0].data) : row[0].data };
}

router.get('/', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const rows = await db.select({
    id: documents.id,
    title: documents.title,
    name: documents.name,
    status: documents.status,
    country: documents.country,
    region: documents.region,
    language: documents.language,
    credits_charged: documents.credits_charged,
    created_at: documents.created_at,
    updated_at: documents.updated_at,
    delivered_at: documents.delivered_at,
    renewed_at: documents.renewed_at,
    archived_at: documents.archived_at,
    expires_at: documents.expires_at,
    version: documents.version,
    type_name: documentTypes.name,
    type_icon: documentTypes.icon,
    type_slug: documentTypes.slug,
  }).from(documents).leftJoin(documentTypes, eq(documentTypes.id, documents.document_type_id)).where(eq(documents.user_id, userId)).orderBy(desc(documents.id));
  res.json({ documents: rows });
});

router.post('/', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const body = z
    .object({
      document_type_id: z.number().int().positive(),
      country: z.string().nullable().optional(),
      region: z.string().nullable().optional(),
      data: z.record(z.unknown()).optional(),
      language: z.enum(['fr', 'en']).default('fr'),
      name: z.string().trim().max(120).optional(),
    })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0]?.message ?? 'Données invalides' });
  const { document_type_id, country, region, data = {}, language, name = '' } = body.data;

  const docType = await getDocType(document_type_id);
  if (!docType || !docType.is_active) return res.status(404).json({ error: 'Type de document introuvable' });

  const title = `Draft — ${docType.name}`;
  const insertResult = await db.insert(documents).values({
    user_id: userId,
    document_type_id,
    title,
    name,
    country: country ?? null,
    region: region ?? null,
    data,
    status: 'draft',
    language,
    version: 0,
  }).returning({ id: documents.id });
  const docId = insertResult[0].id;

  await mergeProfileFromDocument(userId, docType, data as Record<string, unknown>);

  const doc = await loadDoc(docId, userId);
  return res.status(201).json({ document: doc });
});

router.get('/:id', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = await loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  const docType = await getDocType(doc.document_type_id);
  // Conformité stockée à la dernière génération/modification (null si absente) + checklist recalculée.
  const detail = await storedConformityDetail({ ...doc, data: doc.data }, docType?.template ?? 'letter');
  // Boucle d'acceptation (B4) : dernière remise du document (null si aucune).
  const delivery = await latestDelivery(doc.id);
  res.json({
    document: doc,
    document_type: docType,
    conformity: detail?.summary ?? null,
    conformity_checks: detail?.checks ?? null,
    days_until_expiry: daysUntilExpiry(doc),
    delivery,
  });
});

router.patch('/:id', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = await loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  if (doc.status === 'generating') return res.status(409).json({ error: 'Document en cours de génération' });
  const patch = z
    .object({
      data: z.record(z.unknown()).optional(),
      title: z.string().max(200).optional(),
      name: z.string().trim().max(120).optional(),
      country: z.string().nullable().optional(),
      region: z.string().nullable().optional(),
    })
    .safeParse(req.body);
  if (!patch.success) return res.status(400).json({ error: patch.error.issues[0]?.message ?? 'Données invalides' });

  const current = await db.select().from(documents).where(eq(documents.id, doc.id)).limit(1);
  const next = {
    data: patch.data.data ?? (typeof current[0].data === 'string' ? JSON.parse(current[0].data) : current[0].data),
    title: patch.data.title ?? current[0].title,
    name: patch.data.name !== undefined ? patch.data.name : current[0].name,
    country: patch.data.country !== undefined ? patch.data.country : current[0].country,
    region: patch.data.region !== undefined ? patch.data.region : current[0].region,
  };
  await db.update(documents).set({
    data: next.data,
    title: next.title,
    name: next.name,
    country: next.country,
    region: next.region,
    updated_at: new Date(),
  }).where(eq(documents.id, doc.id));
  if (patch.data.data) {
    const docType = await getDocType(doc.document_type_id);
    if (docType) await mergeProfileFromDocument(userId, docType, patch.data.data as Record<string, unknown>);
  }
  const updated = await loadDoc(doc.id, userId);
  res.json({ document: updated });
});

router.delete('/:id', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = await loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  await db.delete(documents).where(eq(documents.id, doc.id));
  await logAudit({ userId, action: 'document.delete', targetType: 'document', targetId: doc.id,
    details: { title: doc.title, status: doc.status }, ipAddress: extractIp(req) });
  res.json({ ok: true });
});

// Cycle de vie (B3) : délivrance, archivage, versions et restauration.
router.post('/:id/deliver', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = await loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  const body = z.object({ validity_days: z.number().int().positive().max(3650).optional().nullable() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0]?.message ?? 'Données invalides' });
  try {
    const updated = await deliverDocument(doc.id, body.data.validity_days);
    // Boucle d'acceptation (B4) : chaque délivrance = une remise tracée (fail-open).
    await createDelivery(doc.id);
    res.json({ document: updated });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Délivrance impossible' });
  }
});

// Boucle d'acceptation (B4) : verdict post-livraison (accepté / refusé + motif fermé).
router.post('/:id/feedback', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = await loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  const body = z
    .object({
      accepted: z.boolean(),
      rejection_reason: z.enum(REJECTION_REASONS).optional(),
      details: z.string().max(500).optional(),
    })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0]?.message ?? 'Verdict invalide' });
  try {
    const delivery = await recordFeedback(doc.id, userId, body.data);
    res.json({ delivery });
  } catch (err) {
    if (err instanceof FeedbackError) {
      return res.status(err.status).json({ error: err.message });
    }
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  }
});

router.post('/:id/archive', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = await loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  try {
    const updated = await archiveDocument(doc.id);
    res.json({ document: updated });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Archivage impossible' });
  }
});

router.get('/:id/versions', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = await loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  res.json({ versions: await listVersions(doc.id), current_version: doc.version });
});

router.post('/:id/versions/:version/restore', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = await loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  try {
    const updated = await restoreVersion(doc.id, Number(req.params.version));
    res.json({ document: updated });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Restauration impossible' });
  }
});

router.post('/:id/generate', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const docId = Number(req.params.id);
  const doc = await loadDoc(docId, userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  if (doc.status === 'generating') return res.status(409).json({ error: 'Document en cours de génération' });

  const docType = await getDocType(doc.document_type_id);
  if (!docType || !docType.is_active) return res.status(404).json({ error: 'Type de document introuvable ou désactivé' });

  const settings = await getSettings();
  const cost = docType.credits_cost;
  const minCredits = Math.max(settings.min_credits_for_generation, cost);
  if (!await hasSufficientCredits(userId, minCredits)) {
    return res.status(402).json({ error: 'Crédits insuffisants. Rechargez votre compte depuis la page Tarifs.' });
  }

  // Réservation atomique : deux clics simultanés ne lancent (et ne facturent) qu'une génération.
  const claimed = await db.update(documents)
    .set({ status: 'generating', error: null, updated_at: new Date() })
    .where(and(eq(documents.id, docId), ne(documents.status, 'generating')))
    .returning({ id: documents.id });
  if (claimed.length === 0) return res.status(409).json({ error: 'Document en cours de génération' });
  // Débit atomique : check + debit dans la même transaction.
  if (!await debitUserAtomic(userId, cost, `Génération « ${docType.name} » (document #${docId})`)) {
    await db.update(documents).set({ status: doc.status, updated_at: new Date() }).where(eq(documents.id, docId));
    return res.status(402).json({ error: 'Crédits insuffisants. Rechargez votre compte depuis la page Tarifs.' });
  }

  const context: GenerationContext = {
    type: docType,
    data: doc.data as Record<string, unknown>,
    country: doc.country,
    region: doc.region,
    language: doc.language,
  };

  try {
    const { content: pipelineContent, trace } = await runAgentPipeline(context);
    // Conformité documentaire : fail-open, ne casse jamais la génération.
    const { content: finalContent, outcome } = await applyDocumentConformity({
      docId,
      type: docType,
      content: pipelineContent,
      data: doc.data as Record<string, unknown>,
      country: doc.country,
      region: doc.region,
      autofix: settings.conformity_autofix,
    });
    const title = extractTitle(finalContent, docType.name, doc.data as Record<string, unknown>);
    // Cycle de vie : une génération sur un document délivré/renouvelé = renouvellement.
    const nextStatus = doc.status === 'delivered' || doc.status === 'renewed' ? 'renewed' : 'generated';
    await db.update(documents).set({
      status: nextStatus,
      content: finalContent,
      title,
      credits_charged: cost,
      renewed_at: nextStatus === 'renewed' ? new Date() : undefined,
      updated_at: new Date(),
    }).where(eq(documents.id, docId));
    await recordVersion(docId, nextStatus === 'renewed' ? 'renewed' : 'generated', finalContent, outcome.summary?.score ?? null, null);
    // Boucle d'acceptation (B4) : un renouvellement est une nouvelle remise (fail-open).
    if (nextStatus === 'renewed') await createDelivery(docId);
    const updated = await loadDoc(docId, userId);
    await logAudit({ userId, action: 'document.generate', targetType: 'document', targetId: docId,
      details: { type_name: docType.name }, ipAddress: extractIp(req) });
    res.json({ document: updated, trace, credits_charged: cost, conformity: outcome.summary, conformity_autofix_applied: outcome.autofixApplied });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.update(documents).set({ status: 'error', error: message, updated_at: new Date() }).where(eq(documents.id, docId));
    await refundUser(userId, cost, `Remboursement suite à l'échec de génération « ${docType.name} » (document #${docId})`);
    // H2 sécurité : ne jamais exposer le message brut de l'erreur IA au client
    // (il peut contenir des URLs, fragments de clé API, détails d'infrastructure).
    const status = (err as { status?: number }).status ?? 500;
    const safeMsg = status >= 500
      ? 'Erreur interne lors de la génération. Réessayez ou changez de modèle.'
      : message;
    res.status(status).json({ error: safeMsg });
  }
});

router.post('/:id/rework', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const docId = Number(req.params.id);
  const doc = await loadDoc(docId, userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  if (doc.status !== 'generated' || !doc.content) {
    return res.status(409).json({ error: 'Le document doit être généré avant d\'être modifié.' });
  }

  const body = z
    .object({
      instruction: z
        .string()
        .trim()
        .min(REWORK_MIN_INSTRUCTION, 'Décrivez la modification demandée.')
        .max(REWORK_MAX_INSTRUCTION, 'Demande de modification trop longue.'),
    })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0]?.message ?? 'Demande invalide' });

  const docType = await getDocType(doc.document_type_id);
  if (!docType || !docType.is_active) return res.status(404).json({ error: 'Type de document introuvable ou désactivé' });

  // Même invariante que la génération : débit atomique avant appel, remboursement automatique en cas d'échec.
  const settings = await getSettings();
  const cost = docType.credits_cost;
  const minCredits = Math.max(settings.min_credits_for_generation, cost);
  if (!await hasSufficientCredits(userId, minCredits)) {
    return res.status(402).json({ error: 'Crédits insuffisants. Rechargez votre compte depuis la page Tarifs.' });
  }

  // Réservation atomique : deux clics simultanés ne lancent (et ne facturent) qu'une génération.
  const claimed = await db.update(documents)
    .set({ status: 'generating', error: null, updated_at: new Date() })
    .where(and(eq(documents.id, docId), eq(documents.status, 'generated')))
    .returning({ id: documents.id });
  if (claimed.length === 0) return res.status(409).json({ error: 'Document en cours de génération' });
  // Débit atomique : check + debit dans la même transaction.
  if (!await debitUserAtomic(userId, cost, `Modification « ${docType.name} » (document #${docId})`)) {
    await db.update(documents).set({ status: 'generated', updated_at: new Date() }).where(eq(documents.id, docId));
    return res.status(402).json({ error: 'Crédits insuffisants. Rechargez votre compte depuis la page Tarifs.' });
  }

  try {
    const formatVariant = await resolveFormatVariant(docType.id, doc.country, doc.region, 'generic');
    const { content, trace } = await runRework({
      type: docType,
      content: doc.content,
      country: doc.country,
      region: doc.region,
      language: doc.language,
      instruction: body.data.instruction,
      format: formatVariant,
    });
    // Conformité après modification : fail-open, ne casse jamais le flux.
    const { content: finalContent, outcome } = await applyDocumentConformity({
      docId,
      type: docType,
      content,
      data: doc.data as Record<string, unknown>,
      country: doc.country,
      region: doc.region,
      autofix: settings.conformity_autofix,
    });
    const title = extractTitle(finalContent, docType.name, doc.data as Record<string, unknown>);
    // Une modification ne change pas le statut de cycle de vie (la route exige status === 'generated' à l'entrée).
    await db.update(documents).set({ status: 'generated', content: finalContent, title, credits_charged: cost, updated_at: new Date() }).where(eq(documents.id, docId));
    await recordVersion(docId, 'rework', finalContent, outcome.summary?.score ?? null, null);
    const updated = await loadDoc(docId, userId);
    res.json({ document: updated, trace, credits_charged: cost, conformity: outcome.summary, conformity_autofix_applied: outcome.autofixApplied });
  } catch (err) {
    if (err instanceof ReworkRefusedError) {
      // Demande hors périmètre : on journalise le refus pour l'audit du harness,
      // on restaure le statut (aucune modification) et on rembourse.
      await db.insert(reworkRefusals).values({
        user_id: userId,
        document_id: doc.id,
        document_type_id: docType.id,
        instruction: body.data.instruction,
        reason: err.message,
        model: err.model ?? null,
      });
      // Sanction automatique (délai de grâce + e-mail d'avertissement) — voir services/sanctions.ts.
      await applyReworkSanction(userId);
      await db.update(documents).set({ status: 'generated', error: null, updated_at: new Date() }).where(eq(documents.id, docId));
      await refundUser(userId, cost, `Remboursement : demande de modification hors périmètre « ${docType.name} » (document #${docId})`);
      return res.status(400).json({ error: err.message });
    }
    const message = err instanceof Error ? err.message : String(err);
    await db.update(documents).set({ status: 'error', error: message, updated_at: new Date() }).where(eq(documents.id, docId));
    await refundUser(userId, cost, `Remboursement suite à l'échec de modification « ${docType.name} » (document #${docId})`);
    // H2 sécurité : ne jamais exposer le message brut de l'erreur IA au client.
    const status = (err as { status?: number }).status ?? 500;
    const safeMsg = status >= 500
      ? 'Erreur interne lors de la modification. Réessayez ou changez de modèle.'
      : message;
    res.status(status).json({ error: safeMsg });
  }
});

router.get('/:id/export', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = await loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  if (doc.status !== 'generated' || !doc.content) return res.status(409).json({ error: 'Document non généré' });

  const format = String(req.query.format ?? 'markdown');
  const docType = await getDocType(doc.document_type_id);
  const userRow = await db.select({ id: users.id, name: users.name, email: users.email, role: users.role, credits: users.credits }).from(users).where(eq(users.id, userId)).limit(1);
  const user = userRow[0];
  const siteName = await getSetting('site_name') ?? 'Binndi';

  const basename = slugify(doc.name || doc.title || docType?.name || 'document');
  const date = new Date().toISOString().slice(0, 10);

  if (format === 'html') {
    const html = await toHtml(doc as any, docType ?? fallbackDocType(), user as any, { site_name: siteName });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${basename}-${date}.html"`);
    return res.send(html);
  }
  if (format === 'docx') {
    const buffer = await toDocxBuffer(doc as any, docType?.template ?? 'letter', docType?.template_config);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${basename}-${date}.docx"`);
    return res.send(buffer);
  }
  if (format === 'pdf') {
    const buffer = await toPdfBuffer(doc as any, docType ?? fallbackDocType(), user as any, { site_name: siteName });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${basename}-${date}.pdf"`);
    return res.send(buffer);
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${basename}-${date}.md"`);
  res.send(toMarkdown(doc.content));
});

function getSiteName(): string {
  // Sync fallback
  return 'Binndi';
}

function fallbackDocType(): DocumentType {
  return {
    id: 0,
    name: 'Document',
    slug: 'document',
    description: '',
    category: '',
    icon: '📄',
    regions: [],
    countries: [],
    credits_cost: 0,
    fields: [],
    system_prompt: '',
    output_format: 'markdown',
    template: 'letter',
    template_config: normalizeTemplateConfig({}, 'letter'),
    language: 'fr',
    writer_agent_id: null,
    reviewer_agent_id: null,
    localizer_agent_id: null,
    is_active: true,
    created_at: '',
  };
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'document';
}

export default router;
