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
import { users, documents, transactions } from '../schema.js';
import { eq, sql, and } from 'drizzle-orm';

const log = createChildLogger('admin-users');

const router = Router();
router.use(requireAuth, requireAdmin);

function safe(u: { id: number; email: string; name: string; role: string; credits: number; is_active: number; created_at: string; last_login_at: string | null }) {
  return u;
}

router.get('/', async (_req: Request, res: Response) => {
  const rows = await db.select({
    id: users.id,
    email: users.email,
    name: users.name,
    role: users.role,
    credits: users.credits,
    is_active: users.is_active,
    created_at: users.created_at,
    last_login_at: users.last_login_at,
  }).from(users).orderBy(users.id);
  // documents_count et credits_spent nécessitent des sous-requêtes : on les calcule via des requêtes séparées
  const enriched = await Promise.all(rows.map(async (u) => {
    const docsCount = await db.select({ count: sql<number>`COUNT(*)` }).from(documents).where(eq(documents.user_id, u.id));
    const spent = await db.select({ sum: sql<number>`COALESCE(SUM(credits_charged),0)` }).from(documents).where(and(eq(documents.user_id, u.id), eq(documents.status, 'generated')));
    return { ...u, documents_count: Number(docsCount[0]?.count ?? 0), credits_spent: Number(spent[0]?.sum ?? 0) };
  }));
  res.json({ users: enriched.map((r) => safe(r as never)) });
});

router.post('/', async (req: Request, res: Response) => {
  const parsed = z
    .object({ email: z.string().email(), name: z.string().min(2), password: z.string().min(8), role: z.enum(['admin', 'user']).default('user'), credits: z.number().min(0).default(0) })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const { email, name, password, role, credits } = parsed.data;
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  if (existing[0]) {
    return res.status(409).json({ error: 'Adresse e-mail déjà utilisée' });
  }
  const hash = bcrypt.hashSync(password, 10);
  const result = await db.insert(users).values({ email: email.toLowerCase(), name, password_hash: hash, role, credits, is_active: true }).returning({ id: users.id });
  res.status(201).json({ user: { id: result[0].id, email, name, role, credits, is_active: true } });
});

router.patch('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { userId: adminId } = req as Request & { userId: number };
  const user = await db.select({ id: users.id, name: users.name, email: users.email, is_active: users.is_active }).from(users).where(eq(users.id, id)).limit(1);
  if (!user[0]) return res.status(404).json({ error: 'Utilisateur introuvable' });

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

  const updates: Record<string, unknown> = {};
  // C2 sécurité : trace des actions nécessitant invalidation de session.
  let invalidateOnBlock = false;
  let invalidateOnPassword = false;

  if (parsed.data.name !== undefined) {
    updates.name = parsed.data.name;
  }
  if (parsed.data.role !== undefined) {
    updates.role = parsed.data.role;
  }
  if (parsed.data.is_active !== undefined) {
    updates.is_active = parsed.data.is_active;
    // Trace du blocage : motif + date lors d'un blocage manuel, effacement à la réactivation.
    if (parsed.data.is_active) {
      updates.blocked_at = null;
      updates.block_reason = null;
      // Nouveau cycle de sanctions : l'avertissement (délai de grâce) repart de zéro.
      updates.rework_warned_at = null;
      updates.rework_grace_count = 0;
    } else {
      updates.blocked_at = new Date();
      // Motif personnalisable (page « Refus du harness ») ou motif par défaut.
      updates.block_reason = parsed.data.block_reason?.trim() || 'Blocage manuel par un administrateur';
      // C2 : invalidation de session si blocage
      if (user[0].is_active) invalidateOnBlock = true;
    }
  }
  if (parsed.data.password !== undefined) {
    updates.password_hash = bcrypt.hashSync(parsed.data.password, 10);
    // C2 : invalidation de session si changement de mot de passe
    invalidateOnPassword = true;
  }
  if (parsed.data.credits !== undefined) {
    if (parsed.data.credits_op === 'add') {
      updates.credits = sql`${users.credits} + ${parsed.data.credits}`;
      if (parsed.data.credits >= 0) {
        await db.insert(transactions).values({ user_id: id, amount: parsed.data.credits, type: 'bonus', description: 'Ajustement de crédits par un administrateur' });
      } else {
        await db.insert(transactions).values({ user_id: id, amount: parsed.data.credits, type: 'charge', description: 'Ajustement de crédits par un administrateur' });
      }
    } else {
      const current = await db.select({ credits: users.credits }).from(users).where(eq(users.id, id)).limit(1);
      const delta = parsed.data.credits - (current[0]?.credits ?? 0);
      updates.credits = parsed.data.credits;
      if (delta !== 0) {
        await db.insert(transactions).values({ user_id: id, amount: delta, type: 'bonus', description: 'Ajustement de crédits par un administrateur' });
      }
    }
  }

  if (Object.keys(updates).length > 0) {
    await db.update(users).set(updates as any).where(eq(users.id, id));
  }

  // C2 sécurité : invalider les sessions après l'écriture en base.
  if (invalidateOnBlock || invalidateOnPassword) {
    await invalidateUserSessions(id);
  }

  // Audit logging (Phase 2) : trace structurée des actions critiques admin.
  const ip = extractIp(req);
  if (parsed.data.is_active === false && user[0].is_active === true) {
    logAudit({ userId: adminId, action: 'user.block', targetType: 'user', targetId: id,
      details: { reason: parsed.data.block_reason?.trim() || 'Blocage manuel', email: user[0].email }, ipAddress: ip });
  }
  if (parsed.data.is_active === true && user[0].is_active === false) {
    logAudit({ userId: adminId, action: 'user.unblock', targetType: 'user', targetId: id,
      details: { email: user[0].email }, ipAddress: ip });
  }
  if (parsed.data.role !== undefined) {
    logAudit({ userId: adminId, action: 'user.role_change', targetType: 'user', targetId: id,
      details: { new_role: parsed.data.role, email: user[0].email }, ipAddress: ip });
  }
  if (parsed.data.password !== undefined) {
    logAudit({ userId: adminId, action: 'user.password_change', targetType: 'user', targetId: id,
      details: { email: user[0].email }, ipAddress: ip });
  }
  if (parsed.data.credits !== undefined) {
    logAudit({ userId: adminId, action: 'user.credits_adjust', targetType: 'user', targetId: id,
      details: { amount: parsed.data.credits, op: parsed.data.credits_op, email: user[0].email }, ipAddress: ip });
  }

  // E-mail de blocage lors d'un blocage manuel (transition actif → bloqué uniquement,
  // pour éviter les doublons) — fire-and-forget : ne doit jamais faire échouer la réponse.
  if (parsed.data.is_active === false && user[0].is_active === true) {
    const reason = parsed.data.block_reason?.trim() || undefined;
    sendAccountBlockedEmail({
      userName: user[0].name,
      userEmail: user[0].email,
      siteName: await getSetting('site_name') ?? 'AfroDocs',
      blockedBy: 'manual',
      ...(reason ? { reason } : {}),
    }).catch((mailErr) => {
      log.error({ err: mailErr }, 'Échec de l\'envoi de l\'e-mail de blocage.');
    });
  }

  // E-mail de réactivation lors d'une réactivation manuelle (transition bloqué → actif
  // uniquement) — fire-and-forget : ne doit jamais faire échouer la réponse.
  if (parsed.data.is_active === true && user[0].is_active === false) {
    sendAccountReactivatedEmail({
      userName: user[0].name,
      userEmail: user[0].email,
      siteName: await getSetting('site_name') ?? 'AfroDocs',
    }).catch((mailErr) => {
      log.error({ err: mailErr }, 'Échec de l\'envoi de l\'e-mail de réactivation.');
    });
  }

  const row = await db.select({ id: users.id, email: users.email, name: users.name, role: users.role, credits: users.credits, is_active: users.is_active, created_at: users.created_at }).from(users).where(eq(users.id, id)).limit(1);
  res.json({ user: safe(row[0] as never) });
});

router.get('/:id/transactions', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const tx = await db.select().from(transactions).where(eq(transactions.user_id, id)).orderBy(transactions.id).limit(100);
  res.json({ transactions: tx });
});

export default router;
