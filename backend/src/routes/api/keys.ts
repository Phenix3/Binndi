import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db.js';
import { createApiKey, listApiKeys, revokeApiKey } from '../../tenant/apiKey.js';

const router = Router();

function getTenantId(req: Parameters<Parameters<typeof router.get>[1]>[0]): number {
  return (req as unknown as { tenantId?: number }).tenantId!;
}

// GET /api/v1/keys — Liste des clés du tenant
router.get('/', (req, res) => {
  const tenantId = getTenantId(req);
  const keys = listApiKeys(tenantId);
  res.json({ data: keys });
});

// POST /api/v1/keys — Créer une nouvelle clé
router.post('/', (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = z.object({ name: z.string().min(1).max(100) }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const { key, apiKey } = createApiKey(tenantId, parsed.data.name);
  res.status(201).json({ data: { key, apiKey } });
});

// DELETE /api/v1/keys/:id — Révoquer une clé
router.delete('/:id', (req, res) => {
  const tenantId = getTenantId(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const key = db.prepare('SELECT * FROM api_keys WHERE id = ? AND tenant_id = ?').get(id, tenantId) as { id: number } | undefined;
  if (!key) {
    return res.status(404).json({ error: 'Clé introuvable' });
  }

  revokeApiKey(id);
  res.json({ data: { revoked: true, id } });
});

export default router;
