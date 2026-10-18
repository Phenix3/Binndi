import crypto from 'node:crypto';
import { db } from '../db.js';
import { logger } from './logger.js';
import type { TenantWebhookEvent } from '../types.js';

const log = logger.child({ module: 'webhooks' });

const MAX_ATTEMPTS = 5;
const RETRY_DELAYS_MS = [60_000, 300_000, 900_000, 3_600_000, 7_200_000]; // 1 min, 5 min, 15 min, 1 h, 2 h
const HTTP_TIMEOUT_MS = 10_000;

/**
 * Signe un payload avec HMAC-SHA256 et le secret du tenant.
 */
export function signWebhookPayload(webhookSecret: string, payload: string): string {
  return crypto.createHmac('sha256', webhookSecret).update(payload).digest('hex');
}

/**
 * Envoie un webhook à l'URL configurée pour un tenant.
 * 
 * - Crée une entrée dans webhook_deliveries (statut pending)
 * * Tente l'envoi HTTP POST avec signature HMAC
 * - En cas d'échec, programme un retry avec backoff exponentiel
 * - Ne lève jamais (fire-and-forget)
 */
export async function dispatchWebhook(
  tenantId: number,
  event: TenantWebhookEvent,
  payload: Record<string, unknown>
): Promise<void> {
  const tenant = db.prepare('SELECT webhook_url, webhook_secret FROM tenants WHERE id = ?').get(tenantId) as
    | { webhook_url: string | null; webhook_secret: string | null }
    | undefined;

  if (!tenant || !tenant.webhook_url || !tenant.webhook_secret) {
    // Pas de webhook configuré — ignorer silencieusement
    return;
  }

  const payloadStr = JSON.stringify(payload);
  const signature = signWebhookPayload(tenant.webhook_secret, payloadStr);

  // Insérer la livraison en attente
  const insertResult = db
    .prepare(`
      INSERT INTO webhook_deliveries (tenant_id, event, payload, status, attempts, created_at)
      VALUES (?, ?, ?, 'pending', 0, datetime('now'))
    `)
    .run(tenantId, event, payloadStr);

  const deliveryId = Number(insertResult.lastInsertRowid);

  // Tenter l'envoi immédiatement (fire-and-forget, ne pas bloquer)
  attemptWebhookDelivery(deliveryId, tenant.webhook_url, signature, payloadStr, 0).catch(() => {
    // L'erreur est déjà loggée dans attemptWebhookDelivery
  });
}

/**
 * Tente une livraison de webhook. En cas d'échek, programme un retry.
 */
async function attemptWebhookDelivery(
  deliveryId: number,
  url: string,
  signature: string,
  payload: string,
  attemptIndex: number
): Promise<void> {
  const attemptNumber = attemptIndex + 1;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Afrodocs-Signature': `sha256=${signature}`,
        'X-Afrodocs-Event': 'webhook',
        'User-Agent': 'AfroDocs-Webhook/1.0',
      },
      body: payload,
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });

    if (response.ok) {
      // Succès — marquer comme délivré
      db.prepare("UPDATE webhook_deliveries SET status = 'delivered', last_attempt_at = datetime('now') WHERE id = ?").run(deliveryId);
      log.info({ deliveryId, attempt: attemptNumber }, 'Webhook délivré.');
      return;
    }

    // Réponse HTTP non-2xx — échec
    const body = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status}: ${body.slice(0, 200)}`);
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    log.warn({ deliveryId, attempt: attemptNumber, error: errorMessage }, 'Tentative de webhook échouée.');

    // Marquer la tentative
    db.prepare("UPDATE webhook_deliveries SET attempts = attempts + 1, last_attempt_at = datetime('now'), last_error = ? WHERE id = ?").run(errorMessage, deliveryId);

    if (attemptNumber >= MAX_ATTEMPTS) {
      // Épuisé — marquer comme échoué définitivement
      db.prepare("UPDATE webhook_deliveries SET status = 'failed' WHERE id = ?").run(deliveryId);
      log.error({ deliveryId, attempts: MAX_ATTEMPTS, error: errorMessage }, 'Webhook échoué après tous les retries.');
      return;
    }

    // Programmer le prochain retry
    const delayMs = RETRY_DELAYS_MS[Math.min(attemptIndex, RETRY_DELAYS_MS.length - 1)];
    setTimeout(() => {
      attemptWebhookDelivery(deliveryId, url, signature, payload, attemptNumber)
        .catch((e) => {
          log.error({ deliveryId, attempt: attemptNumber, error: e instanceof Error ? e.message : String(e) }, 'Retry de webhook échoué.');
        });
    }, delayMs);
  }
}

/**
 * Récupère les livraisons de webhook en attente ou échouées pour un tenant.
 * Utile pour un admin qui veut rejouer des webhooks.
 */
export function getPendingWebhookDeliveries(tenantId: number): Array<{
  id: number;
  event: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
}> {
  return db
    .prepare(`
      SELECT id, event, attempts, last_error, created_at
      FROM webhook_deliveries
      WHERE tenant_id = ? AND status IN ('pending', 'failed')
      ORDER BY created_at DESC
      LIMIT 50
    `)
    .all(tenantId) as Array<{ id: number; event: string; attempts: number; last_error: string | null; created_at: string }>;
}

/**
 * Rejoue une livraison de webhook échouée (remet en statut pending et relance l'envoi).
 */
export function replayWebhookDelivery(deliveryId: number, tenantId: number): boolean {
  const row = db.prepare('SELECT * FROM webhook_deliveries WHERE id = ? AND tenant_id = ? AND status = ?').get(deliveryId, tenantId, 'failed') as
    | { id: number; event: string; payload: string } | undefined;

  if (!row) return false;

  // Récupérer l'URL et le secret du tenant
  const tenant = db.prepare('SELECT webhook_url, webhook_secret FROM tenants WHERE id = ?').get(tenantId) as
    | { webhook_url: string | null; webhook_secret: string | null }
    | undefined;

  if (!tenant?.webhook_url || !tenant.webhook_secret) return false;

  // Remettre en pending et rejouer
  db.prepare("UPDATE webhook_deliveries SET status = 'pending', attempts = 0, last_error = NULL, last_attempt_at = NULL WHERE id = ?").run(deliveryId);

  const signature = signWebhookPayload(tenant.webhook_secret, row.payload);

  attemptWebhookDelivery(deliveryId, tenant.webhook_url, signature, row.payload, 0).catch((e) => {
    log.error({ deliveryId, error: e instanceof Error ? e.message : String(e) }, 'Replay de webhook échoué.');
  });

  return true;
}
