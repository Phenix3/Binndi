import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db.js';
import type { FormatVariant, FormatVariantSpec, InstitutionKind } from '../../types.js';
import { docFormatVariants, documentTypes } from '../../schema.js';
import { eq, sql, and } from 'drizzle-orm';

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
router.get('/', async (req, res) => {
  const tenantId = getTenantId(req);
  const variants = await db.select({
    id: docFormatVariants.id,
    document_type_id: docFormatVariants.document_type_id,
    country: docFormatVariants.country,
    region: docFormatVariants.region,
    institution_kind: docFormatVariants.institution_kind,
    spec: docFormatVariants.spec,
    verified: docFormatVariants.verified,
    source_url: docFormatVariants.source_url,
    notes: docFormatVariants.notes,
    is_active: docFormatVariants.is_active,
    created_at: docFormatVariants.created_at,
    updated_at: docFormatVariants.updated_at,
    tenant_id: docFormatVariants.tenant_id,
    document_type_name: documentTypes.name,
  }).from(docFormatVariants).leftJoin(documentTypes, eq(documentTypes.id, docFormatVariants.document_type_id)).where(eq(docFormatVariants.tenant_id, tenantId)).orderBy(docFormatVariants.created_at);
  res.json({ data: variants });
});

// POST /api/v1/formats — Créer un format
router.post('/', async (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = formatVariantSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const { document_type_id, country, region, institution_kind, spec, verified, source_url, notes, is_active } = parsed.data;

  const result = await db.insert(docFormatVariants).values({
    document_type_id,
    tenant_id: tenantId,
    country: country ?? null,
    region: region ?? null,
    institution_kind,
    spec: JSON.stringify(spec),
    verified,
    source_url: source_url ?? null,
    notes,
    is_active,
  }).returning({ id: docFormatVariants.id });

  const variant = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, result[0].id)).limit(1);
  res.status(201).json({ data: variant[0] });
});

// PUT /api/v1/formats/:id — Mettre à jour un format
router.put('/:id', async (req, res) => {
  const tenantId = getTenantId(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const existing = await db.select().from(docFormatVariants).where(and(eq(docFormatVariants.id, id), eq(docFormatVariants.tenant_id, tenantId))).limit(1);
  if (!existing[0]) {
    return res.status(404).json({ error: 'Format introuvable' });
  }

  const parsed = formatVariantSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const updates = parsed.data;
  const setClause: Record<string, unknown> = {};
  if (updates.country !== undefined) setClause.country = updates.country ?? null;
  if (updates.region !== undefined) setClause.region = updates.region ?? null;
  if (updates.institution_kind !== undefined) setClause.institution_kind = updates.institution_kind;
  if (updates.spec !== undefined) setClause.spec = JSON.stringify(updates.spec);
  if (updates.verified !== undefined) setClause.verified = updates.verified;
  if (updates.source_url !== undefined) setClause.source_url = updates.source_url ?? null;
  if (updates.notes !== undefined) setClause.notes = updates.notes;
  if (updates.is_active !== undefined) setClause.is_active = updates.is_active;
  setClause.updated_at = new Date();

  if (Object.keys(setClause).length === 0) {
    return res.status(400).json({ error: 'Aucun champ à mettre à jour' });
  }

  await db.update(docFormatVariants).set(setClause as any).where(eq(docFormatVariants.id, id));

  const variant = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, id)).limit(1);
  res.json({ data: variant[0] });
});

// DELETE /api/v1/formats/:id — Supprimer un format
router.delete('/:id', async (req, res) => {
  const tenantId = getTenantId(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const existing = await db.select().from(docFormatVariants).where(and(eq(docFormatVariants.id, id), eq(docFormatVariants.tenant_id, tenantId))).limit(1);
  if (!existing[0]) {
    return res.status(404).json({ error: 'Format introuvable' });
  }

  await db.delete(docFormatVariants).where(eq(docFormatVariants.id, id));
  res.json({ data: { deleted: true, id } });
});

export default router;
