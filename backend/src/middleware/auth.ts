import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { db } from '../db.js';
import type { AuthenticatedRequest } from '../types.js';

export const COOKIE_NAME = 'afrodocs_token';

export interface AuthPayload {
  userId: number;
  role: 'admin' | 'user';
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'] });
}

function extractToken(req: Request): string | null {
  // Cookie d'abord (HttpOnly, setté par le backend lors du login/register)
  const cookieToken = (req as unknown as { cookies?: Record<string, string> }).cookies?.afrodocs_token;
  if (cookieToken) return cookieToken;
  // Fallback Authorization header (pour API mobile et backward-compat 30j)
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return null;
}

function verify(req: Request): AuthPayload | null {
  const token = extractToken(req);
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as AuthPayload;
    if (!decoded.userId) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const payload = verify(req);
  if (payload) {
    (req as Request & AuthenticatedRequest).userId = payload.userId;
    (req as Request & AuthenticatedRequest).role = payload.role;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const payload = verify(req);
  if (!payload) {
    return res.status(401).json({ error: 'Authentification requise' });
  }
  const user = db.prepare('SELECT id, is_active FROM users WHERE id = ?').get(payload.userId) as
    | { id: number; is_active: number }
    | undefined;
  if (!user || !user.is_active) {
    return res.status(401).json({ error: 'Compte désactivé ou introuvable' });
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
  return verify(req);
}
