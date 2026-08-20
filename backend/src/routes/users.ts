import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth, requireAdmin, invalidateUserSessions } from '../middleware/auth.js';
import { creditUser, debitUser } from '../services/credits.js';
import { getSetting } from '../services/settings.js';
import { sendAccountBlockedEmail, sendAccountReactivatedEmail } from '../services/mailer.js';
import { logAudit, extractIp } from '../services/audit.js';
import { createChildLogger } from '../services/logger.js';

const log = createChildLogger('admin-users');

const router = Router();
router.use(requireAuth, requireAdmin);

function safe(u: { id: number; email: string; name: string; role: string; credits: number; is_active: number; created_at: string; last_login_at: string | null }) {
  return u;
}

router.get('/', (_req: Request, res: Response) => {
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.credits, u.is_active, u.created_at, u.last_login_at,
              (SELECT COUNT(*) FROM documents d WHERE d.user_id = u.id) as documents_count,
              (SELECT COALESCE(SUM(credits_charged),0) FROM documents d WHERE d.user_id = u.id AND d.status='generated') as credits_spent
       FROM users u ORDER BY u.id DESC`
    )
    .all() as {
    id: number;
    email: string;
    name: string;
    role: string;
    credits: number;
    is_active: number;
    created_at: string;
    last_login_at: string | null;
    documents_count: number;
    credits_spent: number;
  }[];
  res.json({ users: rows.map(safe) });
});

router.post('/', (req: Request, res: Response) => {
  const parsed = z
    .object({ email: z.string().email(), name: z.string().min(2), password: z.string().min(8), role: z.enum(['admin', 'user']).default('user'), credits: z.number().min(0).default(0) })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const { email, name, password, role, credits } = parsed.data;
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase())) {
    return res.status(409).json({ error: 'Adresse e-mail déjà utilisée' });
  }
  const hash = bcrypt.hashSync(password, 10);
  const info = db.prepare('INSERT INTO users (email, name, password_hash, role, credits, is_active) VALUES (?,?,?,?,?,1)').run(email.toLowerCase(), name, hash, role, credits);
  res.status(201).json({ user: { id: Number(info.lastInsertRowid), email, name, role, credits, is_active: 1 } });
});

router.patch('/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { userId: adminId } = req as Request & { userId: number };
  const user = db.prepare('SELECT id, name, email, is_active FROM users WHERE id = ?').get(id) as
    | { id: number; name: string; email: string; is_active: number }
    | undefined;
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });

  // H7 sécurité : un admin ne peut pas modifier son propre rôle, statut ou mot de passe.
  if (id === adminId) {
    const body = req.body ?? {};
    if ('role' in body || 'is_active' in body || 'password' in body) {
      return res.status(403).json({ error: 'Vous ne pouvez pas modifier votre propre rôle, statut ou mot de passe.' });
    }
  }

  const parsed = z
    .object({
      name: z.string().min(2).optional(),
      role: z.enum(['admin', 'user']).optional(),
      is_active: z.boolean().optional(),
      password: z.string().min(8).optional(),
      credits: z.number().min(-1000000).max(1000000).optional(),
      credits_op: z.enum(['set', 'add']).default('set'),
      block_reason: z.string().max(500).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });

  const updates: string[] = [];
  const values: unknown[] = [];
  // C2 sécurité : trace des actions nécessitant invalidation de session.
  let invalidateOnBlock = false;
  let invalidateOnPassword = false;

  if (parsed.data.name !== undefined) {
    updates.push('name = ?');
    values.push(parsed.data.name);
  }
  if (parsed.data.role !== undefined) {
    updates.push('role = ?');
    values.push(parsed.data.role);
  }
  if (parsed.data.is_active !== undefined) {
    updates.push('is_active = ?');
    values.push(parsed.data.is_active ? 1 : 0);
    // Trace du blocage : motif + date lors d'un blocage manuel, effacement à la réactivation.
    if (parsed.data.is_active) {
      updates.push("blocked_at = NULL");
      updates.push("block_reason = NULL");
      // Nouveau cycle de sanctions : l'avertissement (délai de grâce) repart de zéro.
      updates.push("rework_warned_at = NULL");
      updates.push("rework_grace_count = 0");
    } else {
      updates.push("blocked_at = datetime('now')");
      // Motif personnalisable (page « Refus du harness ») ou motif par défaut.
      updates.push('block_reason = ?');
      values.push(parsed.data.block_reason?.trim() || 'Blocage manuel par un administrateur');
      // C2 : invalidation de session si blocage
      if (user.is_active === 1) invalidateOnBlock = true;
    }
  }
  if (parsed.data.password !== undefined) {
    updates.push('password_hash = ?');
    values.push(bcrypt.hashSync(parsed.data.password, 10));
    // C2 : invalidation de session si changement de mot de passe
    invalidateOnPassword = true;
  }
  if (parsed.data.credits !== undefined) {
    if (parsed.data.credits_op === 'add') {
      updates.push('credits = credits + ?');
      values.push(parsed.data.credits);
      if (parsed.data.credits >= 0) {
        db.prepare("INSERT INTO transactions (user_id, amount, type, description) VALUES (?,?, 'bonus', ?)").run(id, parsed.data.credits, 'Ajustement de crédits par un administrateur');
      } else {
        db.prepare("INSERT INTO transactions (user_id, amount, type, description) VALUES (?,?, 'charge', ?)").run(id, parsed.data.credits, 'Ajustement de crédits par un administrateur');
      }
    } else {
      const delta = parsed.data.credits - ((db.prepare('SELECT credits FROM users WHERE id = ?').get(id) as { credits: number }).credits ?? 0);
      updates.push('credits = ?');
      values.push(parsed.data.credits);
      if (delta !== 0) {
        db.prepare("INSERT INTO transactions (user_id, amount, type, description) VALUES (?,?, 'bonus', ?)").run(id, delta, 'Ajustement de crédits par un administrateur');
      }
    }
  }

  if (updates.length > 0) {
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values, id);
  }

  // C2 sécurité : invalider les sessions après l'écriture en base.
  if (invalidateOnBlock || invalidateOnPassword) {
    invalidateUserSessions(id);
  }

  // Audit logging (Phase 2) : trace structurée des actions critiques admin.
  // adminId déjà extrait plus haut pour la garde H7.
  const ip = extractIp(req);
  if (parsed.data.is_active === false && user.is_active === 1) {
    logAudit({ userId: adminId, action: 'user.block', targetType: 'user', targetId: id,
      details: { reason: parsed.data.block_reason?.trim() || 'Blocage manuel', email: user.email }, ipAddress: ip });
  }
  if (parsed.data.is_active === true && user.is_active === 0) {
    logAudit({ userId: adminId, action: 'user.unblock', targetType: 'user', targetId: id,
      details: { email: user.email }, ipAddress: ip });
  }
  if (parsed.data.role !== undefined) {
    logAudit({ userId: adminId, action: 'user.role_change', targetType: 'user', targetId: id,
      details: { new_role: parsed.data.role, email: user.email }, ipAddress: ip });
  }
  if (parsed.data.password !== undefined) {
    logAudit({ userId: adminId, action: 'user.password_change', targetType: 'user', targetId: id,
      details: { email: user.email }, ipAddress: ip });
  }
  if (parsed.data.credits !== undefined) {
    logAudit({ userId: adminId, action: 'user.credits_adjust', targetType: 'user', targetId: id,
      details: { amount: parsed.data.credits, op: parsed.data.credits_op, email: user.email }, ipAddress: ip });
  }

  // E-mail de blocage lors d'un blocage manuel (transition actif → bloqué uniquement,
  // pour éviter les doublons) — fire-and-forget : ne doit jamais faire échouer la réponse.
  if (parsed.data.is_active === false && user.is_active === 1) {
    const reason = parsed.data.block_reason?.trim() || undefined;
    sendAccountBlockedEmail({
      userName: user.name,
      userEmail: user.email,
      siteName: getSetting('site_name') ?? 'AfroDocs',
      blockedBy: 'manual',
      ...(reason ? { reason } : {}),
    }).catch((mailErr) => {
      log.error({ err: mailErr }, 'Échec de l\'envoi de l\'e-mail de blocage.');
    });
  }

  // E-mail de réactivation lors d'une réactivation manuelle (transition bloqué → actif
  // uniquement) — fire-and-forget : ne doit jamais faire échouer la réponse.
  if (parsed.data.is_active === true && user.is_active === 0) {
    sendAccountReactivatedEmail({
      userName: user.name,
      userEmail: user.email,
      siteName: getSetting('site_name') ?? 'AfroDocs',
    }).catch((mailErr) => {
      log.error({ err: mailErr }, 'Échec de l\'envoi de l\'e-mail de réactivation.');
    });
  }

  const row = db.prepare('SELECT id, email, name, role, credits, is_active, created_at FROM users WHERE id = ?').get(id);
  res.json({ user: safe(row as never) });
});

router.get('/:id/transactions', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const tx = db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(id);
  res.json({ transactions: tx });
});

export default router;
