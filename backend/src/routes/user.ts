import { Router, type Request, type Response } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { getUserProfile } from '../services/profile.js';
import { createChildLogger } from '../services/logger.js';

const log = createChildLogger('rgpd');
const router = Router();

/**
 * DELETE /api/user/account — Suppression complète du compte et de toutes les données (RGPD art. 17).
 * Hard delete en transaction : documents + versions + transactions + payments + notifications +
 * deliveries + rework_refusals + le compte lui-même.
 */
router.delete('/account', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const user = db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(userId) as {
    id: number;
    email: string;
    name: string;
  } | undefined;
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });

  db.transaction(() => {
    // Documents (CASCADE supprime aussi document_versions et deliveries)
    db.prepare('DELETE FROM documents WHERE user_id = ?').run(userId);
    // Transactions
    db.prepare('DELETE FROM transactions WHERE user_id = ?').run(userId);
    // Paiements
    db.prepare('DELETE FROM payment_orders WHERE user_id = ?').run(userId);
    // Notifications
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId);
    // Refus harness
    db.prepare('DELETE FROM rework_refusals WHERE user_id = ?').run(userId);
    // Livraisons (au cas où CASCADE ne suffit pas)
    db.prepare('DELETE FROM deliveries WHERE user_id = ?').run(userId);
    // Le compte
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  })();

  log.info({ userId, email: user.email }, 'Compte supprimé (RGPD).');
  res.json({ ok: true, message: 'Votre compte et toutes vos données ont été supprimés.' });
});

/**
 * GET /api/user/export — Export JSON de toutes les données personnelles (RGPD art. 20).
 */
router.get('/export', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const user = db
    .prepare('SELECT id, email, name, role, created_at, last_login_at FROM users WHERE id = ?')
    .get(userId) as Record<string, unknown> | undefined;
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });

  const profile = getUserProfile(userId);
  const documents = db.prepare('SELECT * FROM documents WHERE user_id = ?').all(userId);
  const transactions = db.prepare('SELECT * FROM transactions WHERE user_id = ?').all(userId);
  const payments = db
    .prepare('SELECT id, package_id, amount, currency, status, created_at, paid_at FROM payment_orders WHERE user_id = ?')
    .all(userId);

  const exportData = {
    export_date: new Date().toISOString(),
    user,
    profile,
    documents,
    transactions,
    payments,
  };

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="afrodocs-export-${userId}-${Date.now()}.json"`);
  res.json(exportData);
});

export default router;
