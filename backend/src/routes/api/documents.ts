import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db.js';
import type { Document } from '../../types.js';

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
router.get('/', (req, res) => {
  const tenantId = getTenantId(req);
  const docs = db
    .prepare(`
      SELECT d.id, d.title, d.status, d.created_at, d.updated_at, d.version,
             dt.name as document_type_name
      FROM documents d
      LEFT JOIN document_types dt ON dt.id = d.document_type_id
      WHERE d.tenant_id = ?
      ORDER BY d.created_at DESC
      LIMIT 100
    `)
    .all(tenantId) as Array<Record<string, unknown>>;
  res.json({ data: docs });
});

// POST /api/v1/documents — Créer un brouillon
router.post('/', (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = createDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const { document_type_id, title, country, region, language, data } = parsed.data;

  // Vérifier que le document_type appartient au tenant ou est global
  const docType = db
    .prepare('SELECT * FROM document_types WHERE id = ? AND (tenant_id = ? OR tenant_id IS NULL)')
    .get(document_type_id, tenantId) as { id: number } | undefined;
  if (!docType) {
    return res.status(404).json({ error: 'Type de document introuvable' });
  }

  const docTitle = title || 'Sans titre';
  const result = db
    .prepare(`
      INSERT INTO documents (user_id, document_type_id, title, country, region, data, language, tenant_id, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft')
    `)
    .run(0, document_type_id, docTitle, country || null, region || null, JSON.stringify(data), language, tenantId);

  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(result.lastInsertRowid)) as Document;
  res.status(201).json({ data: doc });
});

// GET /api/v1/documents/:id — Récupérer un document
router.get('/:id', (req, res) => {
  const tenantId = getTenantId(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const doc = db
    .prepare(`
      SELECT d.*, dt.name as document_type_name
      FROM documents d
      LEFT JOIN document_types dt ON dt.id = d.document_type_id
      WHERE d.id = ? AND d.tenant_id = ?
    `)
    .get(id, tenantId) as (Document & { document_type_name?: string }) | undefined;

  if (!doc) {
    return res.status(404).json({ error: 'Document introuvable' });
  }

  res.json({ data: doc });
});

// GET /api/v1/documents/:id/export — Exporter un document
router.get('/:id/export', (req, res) => {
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

  const doc = db
    .prepare('SELECT * FROM documents WHERE id = ? AND tenant_id = ?')
    .get(id, tenantId) as Document | undefined;

  if (!doc) {
    return res.status(404).json({ error: 'Document introuvable' });
  }

  if (!doc.content) {
    return res.status(400).json({ error: 'Le document n\'a pas de contenu généré' });
  }

  const filename = `document-${id}.${format === 'markdown' ? 'md' : format === 'html' ? 'html' : 'txt'}`;

  if (format === 'markdown' || format === 'txt') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(doc.content);
  }

  // HTML — échapper le contenu pour éviter XSS
  const escaped = doc.content
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${doc.title}</title></head><body><pre>${escaped}</pre></body></html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(html);
});

export default router;
