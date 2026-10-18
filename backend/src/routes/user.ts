import { Router, type Request, type Response } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { getUserProfile } from '../services/profile.js';
import { createChildLogger } from '../services/logger.js';
import { users, documents, transactions, paymentOrders, notifications, reworkRefusals, deliveries } from '../schema.js';
import { eq, and } from 'drizzle-orm';

const log = createChildLogger('rgpd');
const router = Router();

/**
 * DELETE /api/user/account — Suppression complète du compte et de toutes les données (RGPD art. 17).
 * Hard delete en transaction : documents + versions + transactions + payments + notifications +
 * deliveries + rework_refusals + le compte lui-même.
 */
router.delete('/account', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const user = await db.select({ id: users.id, email: users.email, name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user[0]) return res.status(404).json({ error: 'Utilisateur introuvable' });

  await db.transaction(async (tx) => {
    // Documents (CASCADE supprime aussi document_versions et deliveries)
    await tx.delete(documents).where(eq(documents.user_id, userId));
    // Transactions
    await tx.delete(transactions).where(eq(transactions.user_id, userId));
    // Paiements
    await tx.delete(paymentOrders).where(eq(paymentOrders.user_id, userId));
    // Notifications
    await tx.delete(notifications).where(eq(notifications.user_id, userId));
    // Refus harness
    await tx.delete(reworkRefusals).where(eq(reworkRefusals.user_id, userId));
    // Livraisons (au cas où CASCADE ne suffit pas)
    await tx.delete(deliveries).where(eq(deliveries.user_id, userId));
    // Le compte
    await tx.delete(users).where(eq(users.id, userId));
  });

  log.info({ userId, email: user[0].email }, 'Compte supprimé (RGPD).');
  res.json({ ok: true, message: 'Votre compte et toutes vos données ont été supprimés.' });
});

/**
 * GET /api/user/export — Export JSON de toutes les données personnelles (RGPD art. 20).
 */
router.get('/export', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const user = await db.select({ id: users.id, email: users.email, name: users.name, role: users.role, created_at: users.created_at, last_login_at: users.last_login_at }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user[0]) return res.status(404).json({ error: 'Utilisateur introuvable' });

  const profile = await getUserProfile(userId);
  const docs = await db.select().from(documents).where(eq(documents.user_id, userId));
  const txns = await db.select().from(transactions).where(eq(transactions.user_id, userId));
  const payments = await db.select({ id: paymentOrders.id, package_id: paymentOrders.package_id, amount: paymentOrders.amount, currency: paymentOrders.currency, status: paymentOrders.status, created_at: paymentOrders.created_at, paid_at: paymentOrders.paid_at }).from(paymentOrders).where(eq(paymentOrders.user_id, userId));

  const exportData = {
    export_date: new Date().toISOString(),
    user: user[0],
    profile,
    documents: docs,
    transactions: txns,
    payments,
  };

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="afrodocs-export-${userId}-${Date.now()}.json"`);
  res.json(exportData);
});

export default router;
