import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db.js';
import { dispatchWebhook, getPendingWebhookDeliveries, replayWebhookDelivery, signWebhookPayload } from '../../services/webhooks.js';
import type { TenantWebhookEvent } from '../../types.js';
import type { ApiAuthRequest } from '../../middleware/apiAuth.js';
import { tenants } from '../../schema.js';
import { eq } from 'drizzle-orm';

const router = Router();

function getTenantId(req: ApiAuthRequest): number {
  return req.tenantId!;
}

// ---------- Événements webhook disponibles ----------

const WEBHOOK_EVENTS: TenantWebhookEvent[] = [
  'document.generated',
  'document.rework_refused',
  'document.delivered',
  'document.expired',
  'quota.threshold',
];

// ---------- Configuration webhook tenant ----------

/**
 * GET /api/v1/webhooks/config — Récupère la config webhook du tenant (URL masquée, secret jamais retourné).
 */
router.get('/config', async (req, res) => {
  const tenantId = getTenantId(req);
  const tenant = await db.select({ webhook_url: tenants.webhook_url, webhook_secret: tenants.webhook_secret }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!tenant[0]) {
    return res.status(404).json({ error: 'Tenant introuvable' });
  }
  const t = tenant[0];
  res.json({
    data: {
      webhook_url: t.webhook_url,
      has_webhook_secret: !!t.webhook_secret,
      events: WEBHOOK_EVENTS,
    },
  });
});

const updateWebhookConfigSchema = z.object({
  webhook_url: z.string().url().nullable().optional(),
  webhook_secret: z.string().min(10).max(500).optional(),
});

/**
 * PUT /api/v1/webhooks/config — Met à jour la config webhook du tenant.
 */
router.put('/config', async (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = updateWebhookConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const { webhook_url, webhook_secret } = parsed.data;
  const fields: string[] = [];
  const values: unknown[] = [];

  if (webhook_url !== undefined) { fields.push('webhook_url = ?'); values.push(webhook_url); }
  if (webhook_secret !== undefined) { fields.push('webhook_secret = ?'); values.push(webhook_secret); }

  if (fields.length === 0) {
    return res.status(400).json({ error: 'Aucun champ à mettre à jour' });
  }

  const setClause: Record<string, unknown> = {};
  if (webhook_url !== undefined) setClause.webhook_url = webhook_url;
  if (webhook_secret !== undefined) setClause.webhook_secret = webhook_secret;

  await db.update(tenants).set(setClause).where(eq(tenants.id, tenantId));
  res.json({ data: { updated: true } });
});

// ---------- Émission de webhook (test) ----------

const emitWebhookSchema = z.object({
  event: z.string(),
  payload: z.record(z.unknown()).default({}),
});

/**
 * POST /api/v1/webhooks/emit — Émet un webhook de test (pour vérifier la config).
 */
router.post('/emit', (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = emitWebhookSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const { event, payload } = parsed.data;
  dispatchWebhook(tenantId, event as TenantWebhookEvent, payload).catch(() => {
    // dispatchWebhook ne lève jamais, mais on attrape au cas où
  });

  res.json({ data: { emitted: true, event } });
});

// ---------- Livraisons en attente / échouées ----------

/**
 * GET /api/v1/webhooks/deliveries — Liste les webhooks en attente ou échoués.
 */
router.get('/deliveries', async (req, res) => {
  const tenantId = getTenantId(req);
  const deliveries = await getPendingWebhookDeliveries(tenantId);
  res.json({ data: deliveries });
});

const replaySchema = z.object({
  delivery_id: z.number().int().positive(),
});

/**
 * POST /api/v1/webhooks/replay — Rejoue un webhook échoué.
 */
router.post('/replay', async (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = replaySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const { delivery_id } = parsed.data;
  const ok = await replayWebhookDelivery(delivery_id, tenantId);
  if (!ok) {
    return res.status(404).json({ error: 'Livraison introuvable ou déjà traitée' });
  }

  res.json({ data: { replayed: true, delivery_id } });
});

export default router;
