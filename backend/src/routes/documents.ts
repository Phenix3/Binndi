import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import type { DocumentType, Document as DocRecord } from '../types.js';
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

const router = Router();

function getDocType(id: number): DocumentType | null {
  const row = db.prepare('SELECT * FROM document_types WHERE id = ?').get(id) as DocumentType | undefined;
  if (!row) return null;
  return {
    ...row,
    regions: JSON.parse(row.regions as unknown as string),
    countries: JSON.parse(row.countries as unknown as string),
    fields: JSON.parse(row.fields as unknown as string),
    template_config: normalizeTemplateConfig(JSON.parse((row.template_config as unknown as string) ?? '{}'), row.template),
  };
}

function loadDoc(id: number, userId: number): DocRecord | null {
  const row = db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as DocRecord | undefined;
  if (!row || row.user_id !== userId) return null;
  return { ...row, data: JSON.parse(row.data as unknown as string) };
}

router.get('/', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const rows = db
    .prepare(
      `SELECT d.id, d.title, d.name, d.status, d.country, d.region, d.language, d.credits_charged, d.created_at, d.updated_at,
              d.delivered_at, d.renewed_at, d.archived_at, d.expires_at, d.version,
              dt.name as type_name, dt.icon as type_icon, dt.slug as type_slug
       FROM documents d LEFT JOIN document_types dt ON dt.id = d.document_type_id
       WHERE d.user_id = ? ORDER BY d.id DESC`
    )
    .all(userId);
  res.json({ documents: rows });
});

router.post('/', requireAuth, (req: Request, res: Response) => {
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

  const docType = getDocType(document_type_id);
  if (!docType || !docType.is_active) return res.status(404).json({ error: 'Type de document introuvable' });

  const title = `Draft — ${docType.name}`;
  const info = db
    .prepare(
      `INSERT INTO documents (user_id, document_type_id, title, name, country, region, data, status, language, version)
       VALUES (?,?,?,?,?,?,?, 'draft', ?, 0)`
    )
    .run(userId, document_type_id, title, name, country ?? null, region ?? null, JSON.stringify(data), language);

  mergeProfileFromDocument(userId, docType, data as Record<string, unknown>);

  const doc = loadDoc(Number(info.lastInsertRowid), userId);
  return res.status(201).json({ document: doc });
});

router.get('/:id', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  const docType = getDocType(doc.document_type_id);
  // Conformité stockée à la dernière génération/modification (null si absente) + checklist recalculée.
  const detail = storedConformityDetail({ ...doc, data: doc.data }, docType?.template ?? 'letter');
  // Boucle d'acceptation (B4) : dernière remise du document (null si aucune).
  const delivery = latestDelivery(doc.id);
  res.json({
    document: doc,
    document_type: docType,
    conformity: detail?.summary ?? null,
    conformity_checks: detail?.checks ?? null,
    days_until_expiry: daysUntilExpiry(doc),
    delivery,
  });
});

router.patch('/:id', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = loadDoc(Number(req.params.id), userId);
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

  const current = db.prepare('SELECT * FROM documents WHERE id = ?').get(doc.id) as DocRecord;
  const next = {
    data: patch.data.data ?? JSON.parse(current.data as unknown as string),
    title: patch.data.title ?? current.title,
    name: patch.data.name !== undefined ? patch.data.name : current.name,
    country: patch.data.country !== undefined ? patch.data.country : current.country,
    region: patch.data.region !== undefined ? patch.data.region : current.region,
  };
  db.prepare('UPDATE documents SET data = ?, title = ?, name = ?, country = ?, region = ?, updated_at = datetime(\'now\') WHERE id = ?').run(
    JSON.stringify(next.data),
    next.title,
    next.name,
    next.country,
    next.region,
    doc.id
  );
  if (patch.data.data) {
    const docType = getDocType(doc.document_type_id);
    if (docType) mergeProfileFromDocument(userId, docType, patch.data.data as Record<string, unknown>);
  }
  const updated = loadDoc(doc.id, userId);
  res.json({ document: updated });
});

router.delete('/:id', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  db.prepare('DELETE FROM documents WHERE id = ?').run(doc.id);
  logAudit({ userId, action: 'document.delete', targetType: 'document', targetId: doc.id,
    details: { title: doc.title, status: doc.status }, ipAddress: extractIp(req) });
  res.json({ ok: true });
});

// Cycle de vie (B3) : délivrance, archivage, versions et restauration.
router.post('/:id/deliver', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  const body = z.object({ validity_days: z.number().int().positive().max(3650).optional().nullable() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0]?.message ?? 'Données invalides' });
  try {
    const updated = deliverDocument(doc.id, body.data.validity_days);
    // Boucle d'acceptation (B4) : chaque délivrance = une remise tracée (fail-open).
    createDelivery(doc.id);
    res.json({ document: updated });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Délivrance impossible' });
  }
});

// Boucle d'acceptation (B4) : verdict post-livraison (accepté / refusé + motif fermé).
router.post('/:id/feedback', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = loadDoc(Number(req.params.id), userId);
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
    const delivery = recordFeedback(doc.id, userId, body.data);
    res.json({ delivery });
  } catch (err) {
    if (err instanceof FeedbackError) {
      return res.status(err.status).json({ error: err.message });
    }
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  }
});

router.post('/:id/archive', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  try {
    const updated = archiveDocument(doc.id);
    res.json({ document: updated });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Archivage impossible' });
  }
});

router.get('/:id/versions', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  res.json({ versions: listVersions(doc.id), current_version: doc.version });
});

router.post('/:id/versions/:version/restore', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const doc = loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  try {
    const updated = restoreVersion(doc.id, Number(req.params.version));
    res.json({ document: updated });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Restauration impossible' });
  }
});

router.post('/:id/generate', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const docId = Number(req.params.id);
  const doc = loadDoc(docId, userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  if (doc.status === 'generating') return res.status(409).json({ error: 'Document en cours de génération' });

  const docType = getDocType(doc.document_type_id);
  if (!docType || !docType.is_active) return res.status(404).json({ error: 'Type de document introuvable ou désactivé' });

  const settings = getSettings();
  const cost = docType.credits_cost;
  const minCredits = Math.max(settings.min_credits_for_generation, cost);
  if (!hasSufficientCredits(userId, minCredits)) {
    return res.status(402).json({ error: 'Crédits insuffisants. Rechargez votre compte depuis la page Tarifs.' });
  }

  db.prepare('UPDATE documents SET status = \'generating\', error = NULL, updated_at = datetime(\'now\') WHERE id = ?').run(docId);
  // Débit atomique : check + debit dans la même transaction SQLite.
  if (!debitUserAtomic(userId, cost, `Génération « ${docType.name} » (document #${docId})`)) {
    db.prepare('UPDATE documents SET status = \'draft\', updated_at = datetime(\'now\') WHERE id = ?').run(docId);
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
    db.prepare(
      `UPDATE documents SET status = ?, content = ?, title = ?, credits_charged = ?,
       renewed_at = CASE WHEN ? = 'renewed' THEN datetime('now') ELSE renewed_at END,
       updated_at = datetime('now') WHERE id = ?`
    ).run(nextStatus, finalContent, title, cost, nextStatus, docId);
    recordVersion(docId, nextStatus === 'renewed' ? 'renewed' : 'generated', finalContent, outcome.summary?.score ?? null, null);
    // Boucle d'acceptation (B4) : un renouvellement est une nouvelle remise (fail-open).
    if (nextStatus === 'renewed') createDelivery(docId);
    const updated = loadDoc(docId, userId);
    logAudit({ userId, action: 'document.generate', targetType: 'document', targetId: docId,
      details: { type_name: docType.name }, ipAddress: extractIp(req) });
    res.json({ document: updated, trace, credits_charged: cost, conformity: outcome.summary, conformity_autofix_applied: outcome.autofixApplied });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    db.prepare('UPDATE documents SET status = \'error\', error = ?, updated_at = datetime(\'now\') WHERE id = ?').run(message, docId);
    refundUser(userId, cost, `Remboursement suite à l'échec de génération « ${docType.name} » (document #${docId})`);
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
  const doc = loadDoc(docId, userId);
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

  const docType = getDocType(doc.document_type_id);
  if (!docType || !docType.is_active) return res.status(404).json({ error: 'Type de document introuvable ou désactivé' });

  // Même invariante que la génération : débit atomique avant appel, remboursement automatique en cas d'échec.
  const settings = getSettings();
  const cost = docType.credits_cost;
  const minCredits = Math.max(settings.min_credits_for_generation, cost);
  if (!hasSufficientCredits(userId, minCredits)) {
    return res.status(402).json({ error: 'Crédits insuffisants. Rechargez votre compte depuis la page Tarifs.' });
  }

  db.prepare('UPDATE documents SET status = \'generating\', error = NULL, updated_at = datetime(\'now\') WHERE id = ?').run(docId);
  // Débit atomique : check + debit dans la même transaction SQLite.
  if (!debitUserAtomic(userId, cost, `Modification « ${docType.name} » (document #${docId})`)) {
    db.prepare('UPDATE documents SET status = \'generated\', updated_at = datetime(\'now\') WHERE id = ?').run(docId);
    return res.status(402).json({ error: 'Crédits insuffisants. Rechargez votre compte depuis la page Tarifs.' });
  }

  try {
    const formatVariant = resolveFormatVariant(docType.id, doc.country, doc.region, 'generic');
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
    db.prepare('UPDATE documents SET status = \'generated\', content = ?, title = ?, credits_charged = ?, updated_at = datetime(\'now\') WHERE id = ?').run(
      finalContent,
      title,
      cost,
      docId
    );
    recordVersion(docId, 'rework', finalContent, outcome.summary?.score ?? null, null);
    const updated = loadDoc(docId, userId);
    res.json({ document: updated, trace, credits_charged: cost, conformity: outcome.summary, conformity_autofix_applied: outcome.autofixApplied });
  } catch (err) {
    if (err instanceof ReworkRefusedError) {
      // Demande hors périmètre : on journalise le refus pour l'audit du harness,
      // on restaure le statut (aucune modification) et on rembourse.
      db.prepare(
        'INSERT INTO rework_refusals (user_id, document_id, document_type_id, instruction, reason, model) VALUES (?,?,?,?,?,?)'
      ).run(userId, doc.id, docType.id, body.data.instruction, err.message, err.model ?? null);
      // Sanction automatique (délai de grâce + e-mail d'avertissement) — voir services/sanctions.ts.
      applyReworkSanction(userId);
      db.prepare('UPDATE documents SET status = \'generated\', error = NULL, updated_at = datetime(\'now\') WHERE id = ?').run(docId);
      refundUser(userId, cost, `Remboursement : demande de modification hors périmètre « ${docType.name} » (document #${docId})`);
      return res.status(400).json({ error: err.message });
    }
    const message = err instanceof Error ? err.message : String(err);
    db.prepare('UPDATE documents SET status = \'error\', error = ?, updated_at = datetime(\'now\') WHERE id = ?').run(message, docId);
    refundUser(userId, cost, `Remboursement suite à l'échec de modification « ${docType.name} » (document #${docId})`);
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
  const doc = loadDoc(Number(req.params.id), userId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });
  if (doc.status !== 'generated' || !doc.content) return res.status(409).json({ error: 'Document non généré' });

  const format = String(req.query.format ?? 'markdown');
  const docType = getDocType(doc.document_type_id);
  const user = db.prepare('SELECT id, name, email, role, credits FROM users WHERE id = ?').get(userId) as {
    id: number;
    name: string;
    email: string;
    role: string;
    credits: number;
  };
  const site = { site_name: getSiteName() };

  const basename = slugify(doc.name || doc.title || docType?.name || 'document');
  const date = new Date().toISOString().slice(0, 10);

  if (format === 'html') {
    const html = toHtml(doc, docType ?? fallbackDocType(), user, site);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${basename}-${date}.html"`);
    return res.send(html);
  }
  if (format === 'docx') {
    const buffer = await toDocxBuffer(doc, docType?.template ?? 'letter', docType?.template_config);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${basename}-${date}.docx"`);
    return res.send(buffer);
  }
  if (format === 'pdf') {
    const buffer = await toPdfBuffer(doc, docType ?? fallbackDocType(), user, site);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${basename}-${date}.pdf"`);
    return res.send(buffer);
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${basename}-${date}.md"`);
  res.send(toMarkdown(doc));
});

function getSiteName(): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = \'site_name\'').get() as { value: string } | undefined;
  return row?.value ?? 'AfroDocs';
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
