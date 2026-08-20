import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { db } from '../db.js';
import type { AuthenticatedRequest } from '../types.js';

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
export function createRefreshToken(userId: number): string {
  const token = crypto.randomBytes(40).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + REFRESH_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)').run(userId, tokenHash, expiresAt);
  return token;
}

/** Vérifie un refresh token : valide, non expiré, appartient à l'utilisateur. Retourne l'ID ou null. */
export function verifyRefreshToken(token: string): { userId: number } | null {
  const tokenHash = hashToken(token);
  const row = db.prepare('SELECT id, user_id, expires_at FROM refresh_tokens WHERE token_hash = ?').get(tokenHash) as
    | { id: number; user_id: number; expires_at: string }
    | undefined;
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    // Token expiré → supprimer
    db.prepare('DELETE FROM refresh_tokens WHERE id = ?').run(row.id);
    return null;
  }
  return { userId: row.user_id };
}

/** Rotation : supprime l'ancien refresh token, crée un nouveau, retourne le nouveau token brut. */
export function rotateRefreshToken(oldToken: string): { token: string; userId: number } | null {
  const tokenHash = hashToken(oldToken);
  const row = db.prepare('SELECT id, user_id, expires_at FROM refresh_tokens WHERE token_hash = ?').get(tokenHash) as
    | { id: number; user_id: number; expires_at: string }
    | undefined;
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    db.prepare('DELETE FROM refresh_tokens WHERE id = ?').run(row.id);
    return null;
  }
  // Supprimer l'ancien token
  db.prepare('DELETE FROM refresh_tokens WHERE id = ?').run(row.id);
  // Créer un nouveau
  const newToken = createRefreshToken(row.user_id);
  return { token: newToken, userId: row.user_id };
}

/** Supprime tous les refresh tokens d'un utilisateur (logout, invalidation de session). */
export function revokeAllRefreshTokens(userId: number): void {
  db.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').run(userId);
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

function verifyPayload(req: Request): AuthPayload | null {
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
export function invalidateUserSessions(userId: number): void {
  db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(userId);
  revokeAllRefreshTokens(userId);
}

// ---------- Middleware ----------

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const payload = verifyPayload(req);
  if (payload) {
    (req as Request & AuthenticatedRequest).userId = payload.userId;
    (req as Request & AuthenticatedRequest).role = payload.role;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const payload = verifyPayload(req);
  if (!payload) {
    return res.status(401).json({ error: 'Authentification requise' });
  }
  const user = db.prepare('SELECT id, is_active, token_version FROM users WHERE id = ?').get(payload.userId) as
    | { id: number; is_active: number; token_version: number }
    | undefined;
  if (!user || !user.is_active) {
    return res.status(401).json({ error: 'Compte désactivé ou introuvable' });
  }
  // C2 sécurité : vérifier que la version de session dans le JWT correspond à la DB.
  if (payload.tokenVersion !== undefined && payload.tokenVersion !== user.token_version) {
    return res.status(401).json({ error: 'Session expirée. Veuillez vous reconnecter.' });
  }
  (req as Request & AuthenticatedRequest).userId = payload.userId;
  (req as Request & AuthenticatedRequest).role = payload.role;
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const authed = req as Request & AuthenticatedRequest;
  if (authed.role !== 'admin') {
    return res.status(403).json({ error: 'Accès réservé aux administrateurs' });
  }
  next();
}

export function getAuth(req: Request): AuthPayload | null {
  return verifyPayload(req);
}
