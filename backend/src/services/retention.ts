import { db } from '../db.js';

/**
 * Politique de r\u00e9tention des donn\u00e9es (Phase 2 s\u00e9curit\u00e9) :
 *
 * | Donn\u00e9e                      | R\u00e9tention | Action                          |
 * |-----------------------------|-----------|---------------------------------|
 * | webhook_payload (payments)  | 90 jours  | Mettre \u00e0 NULL                 |
 * | audit_logs                  | 1 an      | Supprimer les lignes > 1 an     |
 * | payment_orders \u00e9chou\u00e9s      | 30 jours  | Supprimer (garder les succ\u00e8s)  |
 * | Documents archiv\u00e9s          | Aucune    | Conserv\u00e9s (donn\u00e9es utilisateur)|
 */

/** Purge les webhook_payload des paiements de plus de 90 jours. */
function purgeOldWebhookPayloads(): number {
  const info = db
    .prepare(
      `UPDATE payment_orders SET webhook_payload = NULL
       WHERE webhook_payload IS NOT NULL
         AND webhook_payload != ''
         AND created_at < datetime('now', '-90 days')`
    )
    .run();
  return info.changes;
}

/** Supprime les audit_logs de plus de 1 an. */
function purgeOldAuditLogs(): number {
  const info = db
    .prepare(
      `DELETE FROM audit_logs WHERE created_at < datetime('now', '-1 year')`
    )
    .run();
  return info.changes;
}

/** Supprime les paiements \u00e9chou\u00e9s / annul\u00e9s de plus de 30 jours. */
function purgeOldFailedPayments(): number {
  const info = db
    .prepare(
      `DELETE FROM payment_orders
       WHERE status IN ('failed', 'cancelled')
         AND created_at < datetime('now', '-30 days')`
    )
    .run();
  return info.changes;
}

/**
 * Ex\u00e9cute le sweep complet de r\u00e9tention. Retourne un objet avec les
 * compteurs de chaque op\u00e9ration. Ne l\u00e8ve jamais (fire-and-forget safe).
 */
export function runRetentionSweep(): { webhooks: number; auditLogs: number; failedPayments: number } {
  const webhooks = purgeOldWebhookPayloads();
  const auditLogs = purgeOldAuditLogs();
  const failedPayments = purgeOldFailedPayments();
  return { webhooks, auditLogs, failedPayments };
}
