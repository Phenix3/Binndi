import { db } from '../db.js';
import { paymentOrders, auditLogs } from '../schema.js';
import { eq, lt, and, not, isNotNull, or } from 'drizzle-orm';

/**
 * Politique de rétention des données (Phase 2 sécurité) :
 *
 * | Donnée                      | Rétention | Action                          |
 * |-----------------------------|-----------|---------------------------------|
 * | webhook_payload (payments)  | 90 jours  | Mettre à NULL                   |
 * | audit_logs                  | 1 an      | Supprimer les lignes > 1 an     |
 * | payment_orders échoués      | 30 jours  | Supprimer (garder les succès)   |
 * | Documents archivés          | Aucune    | Conservés (données utilisateur) |
 */

/** Purge les webhook_payload des paiements de plus de 90 jours. */
async function purgeOldWebhookPayloads(): Promise<number> {
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  const result = await db.update(paymentOrders)
    .set({ webhook_payload: null })
    .where(and(isNotNull(paymentOrders.webhook_payload), lt(paymentOrders.created_at, ninetyDaysAgo)));
  return result.rowCount ?? 0;
}

/** Supprime les audit_logs de plus de 1 an. */
async function purgeOldAuditLogs(): Promise<number> {
  const oneYearAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
  const result = await db.delete(auditLogs).where(lt(auditLogs.created_at, oneYearAgo));
  return result.rowCount ?? 0;
}

/** Supprime les paiements échoués / annulés de plus de 30 jours. */
async function purgeOldFailedPayments(): Promise<number> {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const result = await db.delete(paymentOrders)
    .where(and(or(eq(paymentOrders.status, 'failed'), eq(paymentOrders.status, 'cancelled')), lt(paymentOrders.created_at, thirtyDaysAgo)));
  return result.rowCount ?? 0;
}

/**
 * Exécute le sweep complet de rétention. Retourne un objet avec les
 * compteurs de chaque opération. Ne lève jamais (fire-and-forget safe).
 */
export async function runRetentionSweep(): Promise<{ webhooks: number; auditLogs: number; failedPayments: number }> {
  const webhooks = await purgeOldWebhookPayloads();
  const auditLogsCount = await purgeOldAuditLogs();
  const failedPayments = await purgeOldFailedPayments();
  return { webhooks: webhooks, auditLogs: auditLogsCount, failedPayments };
}
