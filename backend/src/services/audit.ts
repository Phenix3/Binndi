import { db } from '../db.js';
import { createChildLogger } from './logger.js';
import type { Request } from 'express';
import { auditLogs } from '../schema.js';
import { eq } from 'drizzle-orm';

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
 * Appel asynchrone (PostgreSQL) mais isolé — une erreur d'écriture audit
 * ne doit jamais faire échouer la requête utilisateur (fail-open).
 */
export async function logAudit(entry: AuditEntry): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      user_id: entry.userId ?? null,
      action: entry.action,
      target_type: entry.targetType ?? null,
      target_id: entry.targetId ?? null,
      details: entry.details ?? {},
      ip_address: entry.ipAddress ?? null,
    });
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
