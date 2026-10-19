import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db } from '../db.js';
import { signToken, requireAuth, optionalAuth, ACCESS_COOKIE, REFRESH_COOKIE, createRefreshToken, rotateRefreshToken, revokeAllRefreshTokens } from '../middleware/auth.js';
import { getSetting, getSettings } from '../services/settings.js';
import { creditUser } from '../services/credits.js';
import { getUserProfile, saveUserProfile, PROFILE_FIELDS } from '../services/profile.js';
import type { User } from '../types.js';
import { users, transactions } from '../schema.js';
import { eq, sql, and, isNull } from 'drizzle-orm';
import * as crypto from 'node:crypto';
import { tenants, tenantUsers, apiKeys } from '../schema.js';
import { createTenant } from '../tenant/model.js';
import { addTenantUser } from '../tenant/userModel.js';
import { isActiveTenant } from '../tenant/model.js';

const router = Router();

const registerSchema = z.object({
  email: z.string().email('Adresse e-mail invalide').max(160),
  name: z.string().min(2, 'Le nom doit contenir au moins 2 caractères').max(120),
  password: z.string().min(8, 'Le mot de passe doit contenir au moins 8 caractères').max(128),
});

const ACCESS_MAX_AGE_MS = 15 * 60 * 1000;        // 15 minutes
const REFRESH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 jours

function setAccessCookie(res: Response, token: string): void {
  res.cookie(ACCESS_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: ACCESS_MAX_AGE_MS,
    path: '/',
  });
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: REFRESH_MAX_AGE_MS,
    path: '/',
  });
}

function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { path: '/' });
  res.clearCookie(REFRESH_COOKIE, { path: '/' });
}

async function issueTokens(res: Response, userId: number, role: string, tokenVersion: number): Promise<void> {
  const accessToken = signToken({ userId, role: role as 'admin' | 'user', tokenVersion });
  const refreshToken = await createRefreshToken(userId);
  setAccessCookie(res, accessToken);
  setRefreshCookie(res, refreshToken);
}

router.post('/register', async (req: Request, res: Response) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  }
  const { email, name, password } = parsed.data;
  const existing = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  if (existing[0]) return res.status(409).json({ error: 'Un compte existe déjà avec cette adresse e-mail' });

  const hash = bcrypt.hashSync(password, 10);
  const bonus = Number(await getSetting('registration_bonus_credits')) || 0;

  const insertResult = await db.insert(users).values({ email: email.toLowerCase(), name, password_hash: hash, role: 'user', credits: bonus, is_active: true }).returning({ id: users.id });
  const userId = insertResult[0].id;
  if (bonus > 0) {
    await db.insert(transactions).values({ user_id: userId, amount: bonus, type: 'bonus', description: 'Crédits de bienvenue (inscription)' });
  }

  const row = await db.select({ token_version: users.token_version }).from(users).where(eq(users.id, userId)).limit(1);
  await issueTokens(res, userId, 'user', row[0]?.token_version ?? 1);
  const user = await db.select({ id: users.id, email: users.email, name: users.name, role: users.role, credits: users.credits, is_active: users.is_active, created_at: users.created_at, profile: users.profile }).from(users).where(eq(users.id, userId)).limit(1);
  return res.status(201).json({ user: safe(user[0] as unknown as User) });
});

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Email et mot de passe requis' });
  }
  const user = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  const u = user[0] as unknown as (User & { failed_login_attempts: number; locked_until: Date | null });
  if (!u || !bcrypt.compareSync(password, u.password_hash)) {
    // H5 : incrémenter le compteur de tentatives échouées.
    if (u) {
      const attempts = (u.failed_login_attempts ?? 0) + 1;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        const lockUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000);
        await db.update(users).set({ failed_login_attempts: attempts, locked_until: lockUntil }).where(eq(users.id, u.id));
      } else {
        await db.update(users).set({ failed_login_attempts: attempts }).where(eq(users.id, u.id));
      }
    }
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }
  // H5 : vérifier si le compte est verrouillé.
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    const remaining = Math.ceil((new Date(u.locked_until).getTime() - Date.now()) / 60000);
    return res.status(423).json({ error: `Compte temporairement verrouillé. Réessayez dans ${remaining} minute${remaining > 1 ? 's' : ''}.` });
  }
  if (!u.is_active) return res.status(403).json({ error: 'Compte désactivé. Contactez un administrateur.' });

  // H5 : réinitialiser le compteur de tentatives échouées au login réussi.
  await db.update(users).set({ last_login_at: new Date(), failed_login_attempts: 0, locked_until: null }).where(eq(users.id, u.id));
  const row = await db.select({ token_version: users.token_version }).from(users).where(eq(users.id, u.id)).limit(1);
  await issueTokens(res, u.id, u.role, row[0]?.token_version ?? 1);
  return res.json({ user: safe(u) });
});

// H6 : endpoint de refresh — valide le refresh token, rotate, émet de nouveaux tokens.
router.post('/refresh', async (req: Request, res: Response) => {
  const refreshCookie = (req as unknown as { cookies?: Record<string, string> }).cookies?.afrodocs_refresh;
  if (!refreshCookie) {
    return res.status(401).json({ error: 'Refresh token manquant' });
  }
  const result = await rotateRefreshToken(refreshCookie);
  if (!result) {
    clearAuthCookies(res);
    return res.status(401).json({ error: 'Refresh token invalide ou expiré' });
  }
  const user = await db.select({ id: users.id, role: users.role, is_active: users.is_active, token_version: users.token_version }).from(users).where(eq(users.id, result.userId)).limit(1);
  if (!user[0] || !user[0].is_active) {
    clearAuthCookies(res);
    return res.status(401).json({ error: 'Compte désactivé ou introuvable' });
  }
  await issueTokens(res, user[0].id, user[0].role, user[0].token_version);
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const user = await db.select({ id: users.id, email: users.email, name: users.name, role: users.role, credits: users.credits, is_active: users.is_active, created_at: users.created_at, last_login_at: users.last_login_at }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user[0]) return res.status(404).json({ error: 'Utilisateur introuvable' });
  return res.json({ user: { ...safe(user[0] as unknown as User), profile: await getUserProfile(userId) }, settings: await getSettings() });
});

router.get('/profile', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  res.json({ profile: await getUserProfile(userId), fields: PROFILE_FIELDS });
});

router.put('/profile', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const parsed = z.object({ data: z.record(z.string().nullable().optional()) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Données de profil invalides' });
  const profile = await saveUserProfile(userId, parsed.data.data as Record<string, unknown>);
  res.json({ profile });
});

router.post('/logout', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  await revokeAllRefreshTokens(userId);
  clearAuthCookies(res);
  res.json({ ok: true });
});

router.get('/config', optionalAuth, async (_req: Request, res: Response) => {
  const settings = await getSettings();
  return res.json({
    site_name: settings.site_name,
    site_tagline: settings.site_tagline,
    currency: settings.currency,
    currency_info: settings.currency_info,
    registration_bonus_credits: settings.registration_bonus_credits,
    pricing_tiers: settings.pricing_tiers,
  });
});

/**
 * POST /api/auth/tenant-login
 * Valide email + mot de passe + appartenance au tenant (slug).
 * Retourne une clé API B2B pour ce tenant (en crée une si nécessaire).
 * Authentification par Bearer pour les routes /api/v1.
 */
router.post('/tenant-login', async (req: Request, res: Response) => {
  const { email, password, tenantSlug } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || typeof tenantSlug !== 'string') {
    return res.status(400).json({ error: 'Email, mot de passe et slug du tenant requis' });
  }

  const user = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  const u = user[0] as unknown as (User & { failed_login_attempts: number; locked_until: Date | null });
  if (!u || !bcrypt.compareSync(password, u.password_hash)) {
    if (u) {
      const attempts = (u.failed_login_attempts ?? 0) + 1;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        const lockUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000);
        await db.update(users).set({ failed_login_attempts: attempts, locked_until: lockUntil }).where(eq(users.id, u.id));
      } else {
        await db.update(users).set({ failed_login_attempts: attempts }).where(eq(users.id, u.id));
      }
    }
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    const remaining = Math.ceil((new Date(u.locked_until).getTime() - Date.now()) / 60000);
    return res.status(423).json({ error: `Compte temporairement verrouillé. Réessayez dans ${remaining} minute${remaining > 1 ? 's' : ''}.` });
  }
  if (!u.is_active) return res.status(403).json({ error: 'Compte désactivé. Contactez un administrateur.' });

  // Vérifier l'appartenance au tenant
  const tenantRow = await db.select({ id: tenants.id, name: tenants.name, slug: tenants.slug, status: tenants.status }).from(tenants).where(eq(tenants.slug, tenantSlug.toLowerCase())).limit(1);
  const t = tenantRow[0] as { id: number; name: string; slug: string; status: string } | undefined;
  if (!t) return res.status(404).json({ error: 'Tenant introuvable' });
  if (!isActiveTenant(t as unknown as import('../tenant/model.js').Tenant)) {
    return res.status(403).json({ error: 'Tenant suspendu. Contactez un administrateur.' });
  }

  // Vérifier l'appartenance user-tenant
  const membershipRow = await db.select({ role: tenantUsers.role }).from(tenantUsers).where(and(eq(tenantUsers.tenant_id, t.id), eq(tenantUsers.user_id, u.id))).limit(1);
  if (!membershipRow[0]) {
    return res.status(403).json({ error: 'Vous n\'êtes pas membre de ce tenant.' });
  }

  // Réinitialiser le compteur de tentatives
  await db.update(users).set({ last_login_at: new Date(), failed_login_attempts: 0, locked_until: null }).where(eq(users.id, u.id));

  // Créer une clé API utilisable pour ce tenant (rotation : révoque l'ancienne).
  const existingKeys = await db.select({ id: apiKeys.id }).from(apiKeys).where(and(eq(apiKeys.tenant_id, t.id), isNull(apiKeys.revoked_at)));
  for (const k of existingKeys) {
    await db.update(apiKeys).set({ revoked_at: new Date() }).where(eq(apiKeys.id, k.id));
  }

  const raw = 'ak_live_' + crypto.randomBytes(32).toString('hex');
  const keyHash = bcrypt.hashSync(raw, 10);
  const keyPrefix = raw.slice(0, 16);
  await db.insert(apiKeys).values({ tenant_id: t.id, name: 'Portail tenant', key_prefix: keyPrefix, key_hash: keyHash });

  await db.update(users).set({ last_login_at: new Date(), failed_login_attempts: 0, locked_until: null }).where(eq(users.id, u.id));
  return res.json({
    user: {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      credits: u.credits,
      is_active: u.is_active,
      created_at: u.created_at,
      last_login_at: u.last_login_at ?? null,
      profile: {},
    },
    tenant: { id: t.id, name: t.name, slug: t.slug, role: membershipRow[0]?.role || 'member' },
    apiKey: raw,
  });
});

function safe(u: User) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    credits: u.credits,
    is_active: u.is_active,
    created_at: u.created_at,
    last_login_at: u.last_login_at ?? null,
    profile: u.profile ?? {},
  };
}

export default router;
