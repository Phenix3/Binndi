import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { db } from '../../db.js';
import { consumeDocumentQuota, consumeReworkQuota, consumeCreditsQuota, getUsage, getPlan } from '../../services/billing.js';
import type { ApiAuthRequest } from '../../middleware/apiAuth.js';

const router = Router();

function getTenantId(req: ApiAuthRequest): number {
  return req.tenantId!;
}

// ---------- Quota check avant génération / rework ----------

/**
 * POST /api/v1/billing/check
 * Vérifie si le tenant peut générer un document (quota + crédits).
 * Réponse : { ok: true } ou { ok: false, reason, limit, used }
 */
router.post('/check', async (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = z
    .object({ docs: z.number().int().min(0).default(1), reworks: z.number().int().min(0).default(0), credits: z.number().int().min(0).default(0) })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: 'Paramètres invalides' });
  }

  const { docs = 1, reworks = 0, credits = 0 } = parsed.data;

  // Vérifier document quota
  if (docs > 0) {
    const result = await consumeDocumentQuota(tenantId);
    if (!result.ok) {
      return res.status(402).json({ error: result.reason, limit: result.limit, used: result.used, type: 'documents' });
    }
  }

  // Vérifier rework quota
  if (reworks > 0) {
    const result = await consumeReworkQuota(tenantId);
    if (!result.ok) {
      return res.status(402).json({ error: result.reason, limit: result.limit, used: result.used, type: 'reworks' });
    }
  }

  // Vérifier credits quota
  if (credits > 0) {
    const result = await consumeCreditsQuota(tenantId, credits);
    if (!result.ok) {
      return res.status(402).json({ error: result.reason, limit: result.limit, used: result.used, type: 'credits' });
    }
  }

  res.json({ ok: true });
});

// ---------- Usage ----------

/**
 * GET /api/v1/billing/usage — Consommation du mois en cours
 */
router.get('/usage', async (req, res) => {
  const tenantId = getTenantId(req);
  const plan = await getPlan(tenantId);
  if (!plan) {
    return res.status(404).json({ error: 'Tenant introuvable' });
  }

  const usage = await getUsage(tenantId);
  const limitDocs = plan.quotas.documents;
  const limitCredits = plan.quotas.credits;
  const usedDocs = usage?.documents_used ?? 0;
  const usedCredits = usage?.credits_used ?? 0;
  const usedReworks = usage?.rework_used ?? 0;

  res.json({
    data: {
      period: usage?.period ?? new Date().toISOString().slice(0, 7),
      plan: plan.plan,
      documents: { used: usedDocs, limit: limitDocs, remaining: Math.max(0, limitDocs - usedDocs) },
      reworks: { used: usedReworks, limit: limitDocs },
      credits: { used: usedCredits, limit: limitCredits, remaining: Math.max(0, limitCredits - usedCredits) },
    },
  });
});

// ---------- Checkout Stripe (B2B — carte) ----------

const createCheckoutSchema = z.object({
  plan: z.enum(['starter', 'pro', 'enterprise']),
  success_url: z.string().url().optional(),
  cancel_url: z.string().url().optional(),
});

/**
 * POST /api/v1/billing/checkout — Créer une session de paiement Stripe (carte, B2B).
 * En mode dev sans clé Stripe, retourne une session simulée.
 */
router.post('/checkout', (req, res) => {
  const tenantId = getTenantId(req);
  const parsed = createCheckoutSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Données invalides' });
  }

  const { plan, success_url, cancel_url } = parsed.data;

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) {
    // Mode simulation — retourner une fausse session pour le dev
    const sessionId = `cs_test_${crypto.randomBytes(16).toString('hex')}`;
    res.json({
      data: {
        sessionId,
        url: `/api/v1/billing/checkout/simulate?session=${sessionId}&plan=${plan}`,
        mode: 'simulated',
        plan,
        tenantId,
      },
    });
    return;
  }

  // TODO: intégration Stripe réelle (ajouter stripe npm package)
  res.status(501).json({ error: 'Intégration Stripe non configurée (STRIPE_SECRET_KEY manquant)' });
});

// ---------- Webhook Stripe ----------

/**
 * POST /api/v1/billing/webhook/stripe — Webhook Stripe signé.
 * Événements gérés : checkout.session.completed, invoice.payment_succeeded, etc.
 */
router.post('/webhook/stripe', (req, res) => {
  const signature = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret || !signature) {
    return res.status(400).json({ error: 'Webhook non configuré' });
  }

  // TODO: vérifier la signature Stripe (stripe.webhooks.constructEvent)
  // Pour le moment, accepter et ignorer (mode dev)
  res.status(200).json({ received: true });
});

export default router;
