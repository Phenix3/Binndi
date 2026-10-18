import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db } from '../db.js';
import { signToken, requireAuth, optionalAuth, ACCESS_COOKIE, REFRESH_COOKIE, createRefreshToken, rotateRefreshToken, revokeAllRefreshTokens } from '../middleware/auth.js';
import { getSetting, getSettings } from '../services/settings.js';
import { creditUser } from '../services/credits.js';
import { getUserProfile, saveUserProfile, PROFILE_FIELDS } from '../services/profile.js';
import type { User } from '../types.js';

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

function issueTokens(res: Response, userId: number, role: string, tokenVersion: number): void {
  const accessToken = signToken({ userId, role: role as 'admin' | 'user', tokenVersion });
  const refreshToken = createRefreshToken(userId);
  setAccessCookie(res, accessToken);
  setRefreshCookie(res, refreshToken);
}

router.post('/register', (req: Request, res: Response) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  }
  const { email, name, password } = parsed.data;
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
  if (existing) return res.status(409).json({ error: 'Un compte existe déjà avec cette adresse e-mail' });

  const hash = bcrypt.hashSync(password, 10);
  const bonus = Number(getSetting('registration_bonus_credits')) || 0;

  const info = db.transaction(() => {
    const result = db
      .prepare('INSERT INTO users (email, name, password_hash, role, credits, is_active) VALUES (?,?,?,?,?,1)')
      .run(email.toLowerCase(), name, hash, 'user', bonus);
    const userId = Number(result.lastInsertRowid);
    if (bonus > 0) {
      db.prepare("INSERT INTO transactions (user_id, amount, type, description) VALUES (?,?, 'bonus', ?)").run(
        userId,
        bonus,
        `Crédits de bienvenue (inscription)`
      );
    }
    return userId;
  })();

  const row = db.prepare('SELECT token_version FROM users WHERE id = ?').get(info) as { token_version: number };
  issueTokens(res, info, 'user', row.token_version);
  const user = db.prepare('SELECT id, email, name, role, credits, is_active, created_at, profile FROM users WHERE id = ?').get(info) as User;
  return res.status(201).json({ user: safe(user) });
});

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

router.post('/login', (req: Request, res: Response) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Email et mot de passe requis' });
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase()) as (User & { failed_login_attempts: number; locked_until: string | null }) | undefined;
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    // H5 : incrémenter le compteur de tentatives échouées.
    if (user) {
      const attempts = (user.failed_login_attempts ?? 0) + 1;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        const lockUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000).toISOString();
        db.prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?').run(attempts, lockUntil, user.id);
      } else {
        db.prepare('UPDATE users SET failed_login_attempts = ? WHERE id = ?').run(attempts, user.id);
      }
    }
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }
  // H5 : vérifier si le compte est verrouillé.
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    const remaining = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000);
    return res.status(423).json({ error: `Compte temporairement verrouillé. Réessayez dans ${remaining} minute${remaining > 1 ? 's' : ''}.` });
  }
  if (!user.is_active) return res.status(403).json({ error: 'Compte désactivé. Contactez un administrateur.' });

  // H5 : réinitialiser le compteur de tentatives échouées au login réussi.
  db.prepare("UPDATE users SET last_login_at = datetime('now'), failed_login_attempts = 0, locked_until = NULL WHERE id = ?").run(user.id);
  const row = db.prepare('SELECT token_version FROM users WHERE id = ?').get(user.id) as { token_version: number };
  issueTokens(res, user.id, user.role, row.token_version);
  return res.json({ user: safe(user) });
});

// H6 : endpoint de refresh — valide le refresh token, rotate, émet de nouveaux tokens.
router.post('/refresh', (req: Request, res: Response) => {
  const refreshCookie = (req as unknown as { cookies?: Record<string, string> }).cookies?.afrodocs_refresh;
  if (!refreshCookie) {
    return res.status(401).json({ error: 'Refresh token manquant' });
  }
  const result = rotateRefreshToken(refreshCookie);
  if (!result) {
    clearAuthCookies(res);
    return res.status(401).json({ error: 'Refresh token invalide ou expiré' });
  }
  const user = db.prepare('SELECT id, role, is_active, token_version FROM users WHERE id = ?').get(result.userId) as
    | { id: number; role: string; is_active: number; token_version: number }
    | undefined;
  if (!user || !user.is_active) {
    clearAuthCookies(res);
    return res.status(401).json({ error: 'Compte désactivé ou introuvable' });
  }
  issueTokens(res, user.id, user.role, user.token_version);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const user = db.prepare('SELECT id, email, name, role, credits, is_active, created_at, last_login_at FROM users WHERE id = ?').get(userId) as User | undefined;
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });
  return res.json({ user: { ...safe(user), profile: getUserProfile(userId) }, settings: getSettings() });
});

router.get('/profile', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  res.json({ profile: getUserProfile(userId), fields: PROFILE_FIELDS });
});

router.put('/profile', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const parsed = z.object({ data: z.record(z.string().nullable().optional()) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Données de profil invalides' });
  const profile = saveUserProfile(userId, parsed.data.data as Record<string, unknown>);
  res.json({ profile });
});

router.post('/logout', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  revokeAllRefreshTokens(userId);
  clearAuthCookies(res);
  res.json({ ok: true });
});

/**
 * POST /api/auth/tenant-login
 * Valide email + mot de passe + appartenance au tenant (slug).
 * Retourne une clé API B2B pour ce tenant (en crée une si nécessaire).
 * Authentification par Bearer pour les routes /api/v1.
 */
router.post('/tenant-login', (req: Request, res: Response) => {
  const { email, password, tenantSlug } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || typeof tenantSlug !== 'string') {
    return res.status(400).json({ error: 'Email, mot de passe et slug du tenant requis' });
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase()) as
    | (User & { failed_login_attempts: number; locked_until: string | null })
    | undefined;
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    if (user) {
      const attempts = (user.failed_login_attempts ?? 0) + 1;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        const lockUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000).toISOString();
        db.prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?').run(attempts, lockUntil, user.id);
      } else {
        db.prepare('UPDATE users SET failed_login_attempts = ? WHERE id = ?').run(attempts, user.id);
      }
    }
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    const remaining = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000);
    return res.status(423).json({ error: `Compte temporairement verrouillé. Réessayez dans ${remaining} minute${remaining > 1 ? 's' : ''}.` });
  }
  if (!user.is_active) return res.status(403).json({ error: 'Compte désactivé. Contactez un administrateur.' });

  // Vérifier l'appartenance au tenant
  const tenant = db.prepare('SELECT * FROM tenants WHERE slug = ?').get(tenantSlug.toLowerCase()) as { id: number; name: string; slug: string; status: string } | undefined;
  if (!tenant) return res.status(404).json({ error: 'Tenant introuvable' });
  if (!isActiveTenant({ ...tenant, status: tenant.status as any })) {
    return res.status(403).json({ error: 'Tenant suspendu. Contactez un administrateur.' });
  }

  const membership = db.prepare('SELECT role FROM tenant_users WHERE tenant_id = ? AND user_id = ?').get(tenant.id, user.id) as { role: string } | undefined;
  if (!membership) {
    return res.status(403).json({ error: 'Vous n\'êtes pas membre de ce tenant.' });
  }

  // Réinitialiser le compteur de tentatives
  db.prepare("UPDATE users SET last_login_at = datetime('now'), failed_login_attempts = 0, locked_until = NULL WHERE id = ?").run(user.id);

  // Créer une clé API utilisable pour ce tenant (rotation : révoque l'ancienne).
  const existingKeys = db.prepare('SELECT id FROM api_keys WHERE tenant_id = ? AND revoked_at IS NULL').all(tenant.id) as { id: number }[];
  for (const k of existingKeys) {
    db.prepare('UPDATE api_keys SET revoked_at = datetime(\'now\') WHERE id = ?').run(k.id);
  }

  const raw = 'ak_live_' + require('node:crypto').randomBytes(32).toString('hex');
  const keyHash = bcrypt.hashSync(raw, 10);
  const keyPrefix = raw.slice(0, 16);
  db.prepare('INSERT INTO api_keys (tenant_id, name, key_prefix, key_hash) VALUES (?, ?, ?, ?)').run(tenant.id, 'Portail tenant', keyPrefix, keyHash);

  db.prepare("UPDATE users SET last_login_at = datetime('now'), failed_login_attempts = 0, locked_until = NULL WHERE id = ?").run(user.id);
  return res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      credits: user.credits,
      is_active: user.is_active,
      created_at: user.created_at,
      last_login_at: user.last_login_at ?? null,
      profile: {},
    },
    tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug, role: membership.role },
    apiKey: raw,
  });
});

function isActiveTenant(t: { status: string }): boolean {
  return t.status === 'trial' || t.status === 'active';
}

router.get('/config', optionalAuth, (_req: Request, res: Response) => {
  const settings = getSettings();
  return res.json({
    site_name: settings.site_name,
    site_tagline: settings.site_tagline,
    currency: settings.currency,
    currency_info: settings.currency_info,
    registration_bonus_credits: settings.registration_bonus_credits,
    pricing_tiers: settings.pricing_tiers,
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
