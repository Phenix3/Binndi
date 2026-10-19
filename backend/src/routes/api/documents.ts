import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db.js';
import type { Document } from '../../types.js';
import { documents, documentTypes } from '../../schema.js';
import { eq, and } from 'drizzle-orm';

const router = Router();

// ---------- Schémas ----------

const createDocumentSchema = z.object({
  document_type_id: z.number().int().positive(),
  title: z.string().min(1).max(200).optional(),
  country: z.string().max(100).optional(),
  region: z.string().max(100).optional(),
  language: z.string().max(10).default('fr'),
  data: z.record(z.unknown()).default({}),
});

// ---------- Helpers ----------

function getTenantId(req: Parameters<Parameters<typeof router.get>[1]>[0]): number {
  return (req as unknown as { tenantId?: number }).tenantId!;
}

// ---------- Routes ----------

// GET /api/v1/documents — Liste des documents du tenant
router.get('/', async (req, res) => {
  const tenantId = getTenantId(req);
  const docs = await db.select({
    id: documents.id,
    title: documents.title,
    status: documents.status,
    created_at: documents.created_at,
    updated_at: documents.updated_at,
    version: documents.version,
    document_type_name: documentTypes.name,
  }).from(documents).leftJoin(documentTypes, eq(documentTypes.id, documents.document_type_id)).where(eq(documents.tenant_id, tenantId)).orderBy(documents.created_at).limit(100);
  res.json({ data: docs });
});

// POST /api/v1/documents — Créer un brouillon
router.post('/', async (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = createDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const { document_type_id, title, country, region, language, data } = parsed.data;

  // Vérifier que le document_type appartient au tenant ou est global
  const docType = await db.select({ id: documentTypes.id }).from(documentTypes).where(and(eq(documentTypes.id, document_type_id), eq(documentTypes.tenant_id, tenantId))).limit(1);
  if (!docType[0]) {
    return res.status(404).json({ error: 'Type de document introuvable' });
  }

  const docTitle = title || 'Sans titre';
  const result = await db.insert(documents).values({
    user_id: 0,
    document_type_id,
    title: docTitle,
    country: country ?? null,
    region: region ?? null,
    data: JSON.stringify(data),
    language,
    tenant_id: tenantId,
    status: 'draft',
  }).returning({ id: documents.id });

  const doc = await db.select().from(documents).where(eq(documents.id, result[0].id)).limit(1);
  res.status(201).json({ data: doc[0] });
});

// GET /api/v1/documents/:id — Récupérer un document
router.get('/:id', async (req, res) => {
  const tenantId = getTenantId(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const doc = await db.select({
    id: documents.id,
    user_id: documents.user_id,
    document_type_id: documents.document_type_id,
    title: documents.title,
    name: documents.name,
    country: documents.country,
    region: documents.region,
    data: documents.data,
    status: documents.status,
    content: documents.content,
    language: documents.language,
    credits_charged: documents.credits_charged,
    error: documents.error,
    created_at: documents.created_at,
    updated_at: documents.updated_at,
    conformity_score: documents.conformity_score,
    format_variant_id: documents.format_variant_id,
    delivered_at: documents.delivered_at,
    renewed_at: documents.renewed_at,
    archived_at: documents.archived_at,
    expires_at: documents.expires_at,
    version: documents.version,
    tenant_id: documents.tenant_id,
    document_type_name: documentTypes.name,
  }).from(documents).leftJoin(documentTypes, eq(documentTypes.id, documents.document_type_id)).where(and(eq(documents.id, id), eq(documents.tenant_id, tenantId))).limit(1);

  if (!doc[0]) {
    return res.status(404).json({ error: 'Document introuvable' });
  }

  res.json({ data: doc[0] });
});

// GET /api/v1/documents/:id/export — Exporter un document
router.get('/:id/export', async (req, res) => {
  const tenantId = getTenantId(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const format = (req.query.format as string) || 'markdown';
  const allowedFormats = ['markdown', 'html', 'txt'];
  if (!allowedFormats.includes(format)) {
    return res.status(400).json({ error: `Format « ${format} » non supporté. Formats : ${allowedFormats.join(', ')}` });
  }

  const doc = await db.select().from(documents).where(and(eq(documents.id, id), eq(documents.tenant_id, tenantId))).limit(1);

  if (!doc[0]) {
    return res.status(404).json({ error: 'Document introuvable' });
  }

  const d = doc[0] as unknown as Document;

  if (!d.content) {
    return res.status(400).json({ error: 'Le document n\'a pas de contenu généré' });
  }

  const filename = `document-${id}.${format === 'markdown' ? 'md' : format === 'html' ? 'html' : 'txt'}`;

  if (format === 'markdown' || format === 'txt') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(d.content);
  }

  // HTML — échapper le contenu pour éviter XSS
  const escaped = d.content
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${d.title}</title></head><body><pre>${escaped}</pre></body></html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(html);
});

export default router;
