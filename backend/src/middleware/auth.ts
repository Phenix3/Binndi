import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { db } from '../db.js';
import type { AuthenticatedRequest } from '../types.js';
import { refreshTokens, users } from '../schema.js';
import { eq, sql } from 'drizzle-orm';

export const COOKIE_NAME = 'afrodocs_token';
export const ACCESS_COOKIE = 'afrodocs_access';
export const REFRESH_COOKIE = 'afrodocs_refresh';

// H6 : access token 15 min, refresh token 30 jours.
const ACCESS_EXPIRY = '15m';
const REFRESH_EXPIRY_DAYS = 30;

export interface AuthPayload {
  userId: number;
  role: 'admin' | 'user';
  tokenVersion?: number;
}

/** Signe un access token (durée courte — 15 min). */
export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: ACCESS_EXPIRY as jwt.SignOptions['expiresIn'] });
}

/** Backward-compat : signToken ancien (utilisé pendant la migration). */
export function signLegacyToken(payload: AuthPayload): string {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'] });
}

// ---------- Refresh token helpers ----------

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Génère un refresh token aléatoire, le stocke hashé en DB, retourne le token brut. */
export async function createRefreshToken(userId: number): Promise<string> {
  const token = crypto.randomBytes(40).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + REFRESH_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.insert(refreshTokens).values({ user_id: userId, token_hash: tokenHash, expires_at: expiresAt as any });
  return token;
}

/** Vérifie un refresh token : valide, non expiré, appartient à l'utilisateur. Retourne l'ID ou null. */
export async function verifyRefreshToken(token: string): Promise<{ userId: number } | null> {
  const tokenHash = hashToken(token);
  const row = await db.select({ id: refreshTokens.id, user_id: refreshTokens.user_id, expires_at: refreshTokens.expires_at }).from(refreshTokens).where(eq(refreshTokens.token_hash, tokenHash)).limit(1);
  if (!row[0]) return null;
  if (new Date(row[0].expires_at) < new Date()) {
    // Token expiré → supprimer
    await db.delete(refreshTokens).where(eq(refreshTokens.id, row[0].id));
    return null;
  }
  return { userId: row[0].user_id };
}

/** Rotation : supprime l'ancien refresh token, crée un nouveau, retourne le nouveau token brut. */
export async function rotateRefreshToken(oldToken: string): Promise<{ token: string; userId: number } | null> {
  const tokenHash = hashToken(oldToken);
  const row = await db.select({ id: refreshTokens.id, user_id: refreshTokens.user_id, expires_at: refreshTokens.expires_at }).from(refreshTokens).where(eq(refreshTokens.token_hash, tokenHash)).limit(1);
  if (!row[0]) return null;
  if (new Date(row[0].expires_at) < new Date()) {
    await db.delete(refreshTokens).where(eq(refreshTokens.id, row[0].id));
    return null;
  }
  // Supprimer l'ancien token
  await db.delete(refreshTokens).where(eq(refreshTokens.id, row[0].id));
  // Créer un nouveau
  const newToken = await createRefreshToken(row[0].user_id);
  return { token: newToken, userId: row[0].user_id };
}

/** Supprime tous les refresh tokens d'un utilisateur (logout, invalidation de session). */
export async function revokeAllRefreshTokens(userId: number): Promise<void> {
  await db.delete(refreshTokens).where(eq(refreshTokens.user_id, userId));
}

// ---------- Token extraction ----------

function extractAccessToken(req: Request): string | null {
  // Nouveau cookie HttpOnly (15 min)
  const accessCookie = (req as unknown as { cookies?: Record<string, string> }).cookies?.afrodocs_access;
  if (accessCookie) return accessCookie;
  // Ancien cookie (backward-compat pendant migration)
  const legacyCookie = (req as unknown as { cookies?: Record<string, string> }).cookies?.afrodocs_token;
  if (legacyCookie) return legacyCookie;
  // Fallback Authorization header
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return null;
}

async function verifyPayload(req: Request): Promise<AuthPayload | null> {
  const token = extractAccessToken(req);
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as AuthPayload;
    if (!decoded.userId) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function extractRefreshToken(req: Request): string | null {
  return (req as unknown as { cookies?: Record<string, string> }).cookies?.afrodocs_refresh ?? null;
}

/** Incrémente la version de session d'un utilisateur, invalidant tous les JWT existants. */
export async function invalidateUserSessions(userId: number): Promise<void> {
  await db.update(users).set({ token_version: sql`token_version + 1` }).where(eq(users.id, userId));
  await revokeAllRefreshTokens(userId);
}

// ---------- Middleware ----------

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  verifyPayload(req).then((payload) => {
    if (payload) {
      (req as Request & AuthenticatedRequest).userId = payload.userId;
      (req as Request & AuthenticatedRequest).role = payload.role;
    }
    next();
  }).catch(() => next());
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  verifyPayload(req).then(async (payload) => {
    if (!payload) {
      return res.status(401).json({ error: 'Authentification requise' });
    }
    const user = await db.select({ id: users.id, is_active: users.is_active, token_version: users.token_version }).from(users).where(eq(users.id, payload.userId)).limit(1);
    if (!user[0] || !user[0].is_active) {
      return res.status(401).json({ error: 'Compte désactivé ou introuvable' });
    }
    // C2 sécurité : vérifier que la version de session dans le JWT correspond à la DB.
    if (payload.tokenVersion !== undefined && payload.tokenVersion !== user[0].token_version) {
      return res.status(401).json({ error: 'Session expirée. Veuillez vous reconnecter.' });
    }
    (req as Request & AuthenticatedRequest).userId = payload.userId;
    (req as Request & AuthenticatedRequest).role = payload.role;
    next();
  }).catch(() => res.status(500).json({ error: 'Erreur interne' }));
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const authed = req as Request & AuthenticatedRequest;
  if (authed.role !== 'admin') {
    return res.status(403).json({ error: 'Accès réservé aux administrateurs' });
  }
  next();
}

export async function getAuth(req: Request): Promise<AuthPayload | null> {
  return verifyPayload(req);
}
