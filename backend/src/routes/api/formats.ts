import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db.js';
import type { FormatVariant, FormatVariantSpec, InstitutionKind } from '../../types.js';

const router = Router();

const INSTITUTION_KINDS: InstitutionKind[] = ['generic', 'mairie', 'prefecture', 'universite', 'employeur', 'banque'];

const formatVariantSchema = z.object({
  document_type_id: z.number().int().positive(),
  country: z.string().max(100).nullable().optional(),
  region: z.string().max(100).nullable().optional(),
  institution_kind: z.enum(INSTITUTION_KINDS as [InstitutionKind, ...InstitutionKind[]]).default('generic'),
  spec: z.object({
    recipient: z.string().max(500).optional(),
    closing: z.string().max(500).optional(),
    closing_register: z.string().max(500).optional(),
    required_mentions: z.array(z.string().max(300)).default([]),
    attachments: z.array(z.string().max(300)).default([]),
    subject_prefix: z.string().max(200).optional(),
    content_overrides: z.record(z.unknown()).optional(),
  }).default({}),
  verified: z.boolean().default(false),
  source_url: z.string().max(500).nullable().optional(),
  notes: z.string().max(1000).default(''),
  is_active: z.boolean().default(true),
});

function getTenantId(req: Parameters<Parameters<typeof router.get>[1]>[0]): number {
  return (req as unknown as { tenantId?: number }).tenantId!;
}

// GET /api/v1/formats — Liste des formats du tenant
router.get('/', (req, res) => {
  const tenantId = getTenantId(req);
  const variants = db
    .prepare(`
      SELECT v.*, dt.name as document_type_name
      FROM doc_format_variants v
      LEFT JOIN document_types dt ON dt.id = v.document_type_id
      WHERE v.tenant_id = ? OR v.tenant_id IS NULL
      ORDER BY v.created_at DESC
    `)
    .all(tenantId) as Array<Record<string, unknown>>;
  res.json({ data: variants });
});

// POST /api/v1/formats — Créer un format
router.post('/', (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = formatVariantSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const { document_type_id, country, region, institution_kind, spec, verified, source_url, notes, is_active } = parsed.data;

  const result = db
    .prepare(`
      INSERT INTO doc_format_variants (document_type_id, tenant_id, country, region, institution_kind, spec, verified, source_url, notes, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(document_type_id, tenantId, country || null, region || null, institution_kind, JSON.stringify(spec), verified ? 1 : 0, source_url || null, notes, is_active ? 1 : 0);

  const variant = db.prepare('SELECT * FROM doc_format_variants WHERE id = ?').get(Number(result.lastInsertRowid)) as FormatVariant;
  res.status(201).json({ data: variant });
});

// PUT /api/v1/formats/:id — Mettre à jour un format
router.put('/:id', (req, res) => {
  const tenantId = getTenantId(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const existing = db
    .prepare('SELECT * FROM doc_format_variants WHERE id = ? AND (tenant_id = ? OR tenant_id IS NULL)')
    .get(id, tenantId) as FormatVariant | undefined;
  if (!existing) {
    return res.status(404).json({ error: 'Format introuvable' });
  }

  const parsed = formatVariantSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const updates = parsed.data;
  const fields: string[] = [];
  const values: unknown[] = [];

  if (updates.country !== undefined) { fields.push('country = ?'); values.push(updates.country || null); }
  if (updates.region !== undefined) { fields.push('region = ?'); values.push(updates.region || null); }
  if (updates.institution_kind !== undefined) { fields.push('institution_kind = ?'); values.push(updates.institution_kind); }
  if (updates.spec !== undefined) { fields.push('spec = ?'); values.push(JSON.stringify(updates.spec)); }
  if (updates.verified !== undefined) { fields.push('verified = ?'); values.push(updates.verified ? 1 : 0); }
  if (updates.source_url !== undefined) { fields.push('source_url = ?'); values.push(updates.source_url || null); }
  if (updates.notes !== undefined) { fields.push('notes = ?'); values.push(updates.notes); }
  if (updates.is_active !== undefined) { fields.push('is_active = ?'); values.push(updates.is_active ? 1 : 0); }

  if (fields.length === 0) {
    return res.status(400).json({ error: 'Aucun champ à mettre à jour' });
  }

  fields.push("updated_at = datetime('now')");
  db.prepare(`UPDATE doc_format_variants SET ${fields.join(', ')} WHERE id = ?`).run(...values, id);

  const variant = db.prepare('SELECT * FROM doc_format_variants WHERE id = ?').get(id) as FormatVariant;
  res.json({ data: variant });
});

// DELETE /api/v1/formats/:id — Supprimer un format
router.delete('/:id', (req, res) => {
  const tenantId = getTenantId(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const existing = db
    .prepare('SELECT * FROM doc_format_variants WHERE id = ? AND tenant_id = ?')
    .get(id, tenantId) as FormatVariant | undefined;
  if (!existing) {
    return res.status(404).json({ error: 'Format introuvable' });
  }

  db.prepare('DELETE FROM doc_format_variants WHERE id = ?').run(id);
  res.json({ data: { deleted: true, id } });
});

export default router;
