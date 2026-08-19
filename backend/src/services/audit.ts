import { db } from '../db.js';
import { createChildLogger } from './logger.js';
import type { Request } from 'express';

const log = createChildLogger('audit');

export interface AuditEntry {
  userId?: number | null;
  action: string;
  targetType?: string | null;
  targetId?: number | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}

/**
 * Enregistre une entrée dans la table audit_logs.
 * Appel synchrone (SQLite) mais isolé — une erreur d'écriture audit
 * ne doit jamais faire échouer la requête utilisateur (fail-open).
 */
export function logAudit(entry: AuditEntry): void {
  try {
    db.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details, ip_address)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      entry.userId ?? null,
      entry.action,
      entry.targetType ?? null,
      entry.targetId ?? null,
      JSON.stringify(entry.details ?? {}),
      entry.ipAddress ?? null
    );
  } catch {
    // Fail-open : l'audit logging ne doit jamais bloquer l'action utilisateur.
    log.error({ action: entry.action, userId: entry.userId }, "Échec d'écriture audit.");
  }
}

/**
 * Extrait l'adresse IP depuis la requête (support proxy via X-Forwarded-For).
 */
export function extractIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim();
  }
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}
