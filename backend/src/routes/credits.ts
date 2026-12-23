import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { creditUser, listTransactions, getBalance } from '../services/credits.js';
import { getSetting } from '../services/settings.js';
import { config } from '../config.js';
import { creditPackages } from '../schema.js';
import { eq, and } from 'drizzle-orm';

const router = Router();

// Simulation de paiement : achat d'un pack de crédits (sandbox uniquement)
// En mode live, rediriger vers /api/payments/initiate
router.post('/purchase', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };

  // En mode live, et toujours en production, le paiement passe par /api/payments/initiate
  const paymentMode = await getSetting('payment_mode');
  if (paymentMode === 'live' || !config.allowSimulatedPurchases) {
    return res.status(400).json({
      error: 'Utilisez /api/payments/initiate pour les paiements réels.',
      use_payments: true,
    });
  }

  const parsed = z.object({ package_id: z.number().int().positive() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Package invalide' });

  const pkg = await db.select().from(creditPackages).where(and(eq(creditPackages.id, parsed.data.package_id), eq(creditPackages.is_active, true))).limit(1);
  if (!pkg[0]) return res.status(404).json({ error: 'Package de crédits introuvable' });

  const currency = (await getSetting('currency')) || 'XOF';
  const reference = `PAY-${Date.now()}-${userId}`;
  await creditUser(userId, pkg[0].credits, 'purchase', `Achat du pack « ${pkg[0].name} » (${pkg[0].credits} crédits, ${pkg[0].price} ${currency}, simulation)`, reference);

  res.json({
    ok: true,
    reference,
    credits_added: pkg[0].credits,
    balance: await getBalance(userId),
    message: `Le pack « ${pkg[0].name} » a été ajouté à votre compte.`,
  });
});

router.get('/transactions', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  res.json({ transactions: await listTransactions(userId, 100), balance: await getBalance(userId) });
});

export default router;
