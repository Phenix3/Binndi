import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db } from '../db.js';
import { signToken, requireAuth, optionalAuth, COOKIE_NAME } from '../middleware/auth.js';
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

const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 jours

function setTokenCookie(res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: COOKIE_MAX_AGE_MS,
    path: '/',
  });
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

  // Lire la version de session nouvellement créée (valeur par défaut = 1).
  const row = db.prepare('SELECT token_version FROM users WHERE id = ?').get(info) as { token_version: number };
  const token = signToken({ userId: info, role: 'user', tokenVersion: row.token_version });
  setTokenCookie(res, token);
  // C1 sécurité : le token JWT n'est JAMAIS retourné dans le body — il est géré
  // uniquement par le cookie HttpOnly (non lisible par JavaScript).
  const user = db.prepare('SELECT id, email, name, role, credits, is_active, created_at, profile FROM users WHERE id = ?').get(info) as User;
  return res.status(201).json({ user: safe(user) });
});

router.post('/login', (req: Request, res: Response) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Email et mot de passe requis' });
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase()) as User | undefined;
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }
  if (!user.is_active) return res.status(403).json({ error: 'Compte désactivé. Contactez un administrateur.' });

  db.prepare('UPDATE users SET last_login_at = datetime(\'now\') WHERE id = ?').run(user.id);
  // Lire la version de session courante pour l'inclure dans le JWT.
  const row = db.prepare('SELECT token_version FROM users WHERE id = ?').get(user.id) as { token_version: number };
  const token = signToken({ userId: user.id, role: user.role, tokenVersion: row.token_version });
  setTokenCookie(res, token);
  // C1 sécurité : le token JWT n'est JAMAIS retourné dans le body — il est géré
  // uniquement par le cookie HttpOnly (non lisible par JavaScript).
  return res.json({ user: safe(user) });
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

router.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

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
