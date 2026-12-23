import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import {
  initiatePayment,
  handleKpayWebhook,
  getPaymentStatus,
  reconcilePayment,
  listPaymentOrders,
  maskPhone,
} from '../services/payment.js';
import { createChildLogger } from '../services/logger.js';

const log = createChildLogger('payment-route');
const router = Router();

// ──────────────────────────────────────────────────────────────────
// Rate limiting (simple in-memory)
// ──────────────────────────────────────────────────────────────────

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 5; // 5 requests per minute

function checkRateLimit(userId: number): boolean {
  const key = `payment:${userId}`;
  const now = Date.now();
  const entry = rateLimitMap.get(key);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

// ──────────────────────────────────────────────────────────────────
// POST /api/payments/initiate — Initiate a payment
// ──────────────────────────────────────────────────────────────────

router.post('/initiate', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };

  // Rate limiting
  if (!checkRateLimit(userId)) {
    return res.status(429).json({ error: 'Trop de demandes. Réessayez dans une minute.' });
  }

  // Validate input
  const parsed = z
    .object({
      package_id: z.number().int().positive(),
      phone_number: z.string().min(8).max(20),
      customer_name: z.string().max(100).optional(),
      email: z.string().email().optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: 'Paramètres invalides' });
  }

  try {
    const result = await initiatePayment({
      userId,
      packageId: parsed.data.package_id,
      phoneNumber: parsed.data.phone_number,
      customerName: parsed.data.customer_name,
      email: parsed.data.email,
    });

    log.info({ orderId: result.orderId, ref: result.kpayRefId, phone: maskPhone(parsed.data.phone_number) }, 'Paiement initié.');

    res.json(result);
  } catch (error) {
    const message = (error as Error).message;
    log.error({ err: message }, 'Erreur lors de l\'initiation du paiement.');

    if (message.includes('désactivé')) {
      return res.status(400).json({ error: 'Le paiement est temporairement désactivé.' });
    }
    if (message.includes('introuvable')) {
      return res.status(404).json({ error: 'Pack de crédits introuvable.' });
    }
    if (message.includes('incomplète')) {
      return res.status(500).json({ error: 'Configuration de paiement incomplète.' });
    }

    res.status(502).json({ error: 'Erreur du service de paiement. Réessayez.' });
  }
});

// ──────────────────────────────────────────────────────────────────
// GET /api/payments/:id/status — Check payment status
// ──────────────────────────────────────────────────────────────────

router.get('/:id/status', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const orderId = parseInt(String(req.params.id), 10);

  if (isNaN(orderId)) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const status = await getPaymentStatus(orderId, userId);

  if (!status) {
    return res.status(404).json({ error: 'Commande introuvable' });
  }

  res.json(status);
});

// ──────────────────────────────────────────────────────────────────
// POST /api/payments/webhook/kpay — K-PAY webhook callback
// ──────────────────────────────────────────────────────────────────

router.post('/webhook/kpay', async (req: Request, res: Response) => {
  try {
    // La signature porte sur les octets reçus, pas sur le JSON ré-encodé (voir app.ts).
    const payload = (req as Request & { rawBody?: Buffer }).rawBody?.toString('utf8') ?? '';

    // Get signature from headers (K-PAY may send it in different headers)
    const signature =
      (req.headers['x-kpay-signature'] as string) ||
      (req.headers['x-webhook-signature'] as string) ||
      '';

    const result = await handleKpayWebhook(payload, signature);

    log.info({ orderId: result.orderId, handled: result.handled }, 'Webhook traité.');

    // K-PAY expects this specific response format
    res.json({
      tid: (req.body as Record<string, unknown>).tid || '',
      refid: (req.body as Record<string, unknown>).refid || '',
      reply: 'OK',
    });
  } catch (error) {
    log.error({ err: (error as Error).message }, 'Erreur lors du traitement du webhook.');
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// ──────────────────────────────────────────────────────────────────
// GET /api/payments/:id/check — Vérifie la commande auprès de K-PAY
// ──────────────────────────────────────────────────────────────────

router.get('/:id/check', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const orderId = parseInt(String(req.params.id), 10);

  if (isNaN(orderId)) {
    return res.status(400).json({ error: 'ID invalide' });
  }

  const status = await getPaymentStatus(orderId, userId);

  if (!status) {
    return res.status(404).json({ error: 'Commande introuvable' });
  }

  try {
    await reconcilePayment(orderId);
    res.json(await getPaymentStatus(orderId, userId));
  } catch (error) {
    log.warn({ orderId, err: (error as Error).message }, 'Vérification K-PAY impossible.');
    res.status(502).json({ error: 'Impossible de vérifier le statut auprès de K-PAY' });
  }
});

// ──────────────────────────────────────────────────────────────────
// GET /api/payments — List user's payment history
// ──────────────────────────────────────────────────────────────────

router.get('/', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);

  const { orders, total } = await listPaymentOrders({ userId, limit, offset });

  res.json({ orders, total, limit, offset });
});

export default router;
