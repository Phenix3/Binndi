import crypto from 'node:crypto';
import { db } from '../db.js';
import { logger } from './logger.js';
import type { TenantWebhookEvent } from '../types.js';
import { tenants, webhookDeliveries } from '../schema.js';
import { eq, and, sql, or } from 'drizzle-orm';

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
  const tenantRow = await db.select({ webhook_url: tenants.webhook_url, webhook_secret: tenants.webhook_secret }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const t = tenantRow[0];

  if (!t || !t.webhook_url || !t.webhook_secret) {
    // Pas de webhook configuré — ignorer silencieusement
    return;
  }

  const payloadStr = JSON.stringify(payload);
  const signature = signWebhookPayload(t.webhook_secret, payloadStr);

  // Insérer la livraison en attente
  const insertResult = await db.insert(webhookDeliveries).values({
    tenant_id: tenantId,
    event,
    payload,
    status: 'pending',
    attempts: 0,
  }).returning({ id: webhookDeliveries.id });

  const deliveryId = insertResult[0].id;

  // Tenter l'envoi immédiatement (fire-and-forget, ne pas bloquer)
  attemptWebhookDelivery(deliveryId, t.webhook_url, signature, payloadStr, 0).catch(() => {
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
        'X-Binndi-Signature': `sha256=${signature}`,
        'X-Binndi-Event': 'webhook',
        'User-Agent': 'Binndi-Webhook/1.0',
      },
      body: payload,
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });

    if (response.ok) {
      // Succès — marquer comme délivré
      await db.update(webhookDeliveries).set({ status: 'delivered', last_attempt_at: new Date() }).where(eq(webhookDeliveries.id, deliveryId));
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
    await db.update(webhookDeliveries).set({ attempts: sql`${webhookDeliveries.attempts} + 1`, last_attempt_at: new Date(), last_error: errorMessage }).where(eq(webhookDeliveries.id, deliveryId));

    if (attemptNumber >= MAX_ATTEMPTS) {
      // Épuisé — marquer comme échoué définitivement
      await db.update(webhookDeliveries).set({ status: 'failed' }).where(eq(webhookDeliveries.id, deliveryId));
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
export async function getPendingWebhookDeliveries(tenantId: number): Promise<Array<{
  id: number;
  event: string;
  attempts: number;
  last_error: string | null;
  created_at: Date;
}>> {
  const rows = await db.select({ id: webhookDeliveries.id, event: webhookDeliveries.event, attempts: webhookDeliveries.attempts, last_error: webhookDeliveries.last_error, created_at: webhookDeliveries.created_at }).from(webhookDeliveries).where(and(eq(webhookDeliveries.tenant_id, tenantId), or(eq(webhookDeliveries.status, 'pending'), eq(webhookDeliveries.status, 'failed')))).orderBy(webhookDeliveries.created_at).limit(50);
  return rows;
}

/**
 * Rejoue une livraison de webhook échouée (remet en statut pending et relance l'envoi).
 */
export async function replayWebhookDelivery(deliveryId: number, tenantId: number): Promise<boolean> {
  const row = await db.select({ id: webhookDeliveries.id, event: webhookDeliveries.event, payload: webhookDeliveries.payload }).from(webhookDeliveries).where(and(eq(webhookDeliveries.id, deliveryId), eq(webhookDeliveries.tenant_id, tenantId), eq(webhookDeliveries.status, 'failed'))).limit(1);

  if (!row[0]) return false;

  const tenantRow = await db.select({ webhook_url: tenants.webhook_url, webhook_secret: tenants.webhook_secret }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const t = tenantRow[0];

  if (!t?.webhook_url || !t.webhook_secret) return false;

  // Remettre en pending et rejouer
  await db.update(webhookDeliveries).set({ status: 'pending', attempts: 0, last_error: null, last_attempt_at: null }).where(eq(webhookDeliveries.id, deliveryId));

  const payloadStr = JSON.stringify(row[0].payload);
  const signature = signWebhookPayload(t.webhook_secret, payloadStr);

  attemptWebhookDelivery(deliveryId, t.webhook_url, signature, payloadStr, 0).catch((e) => {
    log.error({ deliveryId, error: e instanceof Error ? e.message : String(e) }, 'Replay de webhook échoué.');
  });

  return true;
}
