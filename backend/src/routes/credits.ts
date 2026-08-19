import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { creditUser, listTransactions, getBalance } from '../services/credits.js';
import { getSetting } from '../services/settings.js';

const router = Router();

// Simulation de paiement : achat d'un pack de crédits (sandbox uniquement)
// En mode live, rediriger vers /api/payments/initiate
router.post('/purchase', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };

  // En mode live, le paiement doit passer par /api/payments/initiate
  const paymentMode = getSetting('payment_mode');
  if (paymentMode === 'live') {
    return res.status(400).json({ 
      error: 'Utilisez /api/payments/initiate pour les paiements réels.',
      use_payments: true 
    });
  }

  const parsed = z.object({ package_id: z.number().int().positive() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Package invalide' });

  const pkg = db.prepare('SELECT * FROM credit_packages WHERE id = ? AND is_active = 1').get(parsed.data.package_id) as
    | { id: number; name: string; credits: number; price: number }
    | undefined;
  if (!pkg) return res.status(404).json({ error: 'Package de crédits introuvable' });

  const reference = `PAY-${Date.now()}-${userId}`;
  creditUser(userId, pkg.credits, 'purchase', `Achat du pack « ${pkg.name} » (${pkg.credits} crédits, ${pkg.price} €)`, reference);

  res.json({
    ok: true,
    reference,
    credits_added: pkg.credits,
    balance: getBalance(userId),
    message: `Le pack « ${pkg.name} » a été ajouté à votre compte.`,
  });
});

router.get('/transactions', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  res.json({ transactions: listTransactions(userId, 100), balance: getBalance(userId) });
});

export default router;
