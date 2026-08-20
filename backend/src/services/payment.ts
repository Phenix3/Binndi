import crypto from 'node:crypto';
import { db } from '../db.js';
import { getSetting } from './settings.js';
import { createChildLogger } from './logger.js';

const log = createChildLogger('payment');

// ──────────────────────────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────────────────────────

export interface PaymentInitiateRequest {
  userId: number;
  packageId: number;
  phoneNumber: string;
  customerName?: string;
  email?: string;
}

export interface PaymentInitiateResponse {
  orderId: number;
  kpayRefId: string;
  status: 'pending' | 'redirect';
  paymentUrl?: string;
  amount: number;
  currency: string;
}

export interface PaymentStatus {
  orderId: number;
  status: 'pending' | 'processing' | 'succeeded' | 'failed' | 'cancelled';
  kpayRefId: string;
  amount: number;
  currency: string;
  paidAt?: string;
}

export interface KpayPaymentResponse {
  reply: string;
  url: string;
  success: number;
  authkey: string;
  tid: string;
  refid: string;
  retcode: number;
}

export interface KpayStatusResponse {
  tid: string;
  refid: string;
  momtransactionid?: string;
  statusid: string; // "01" = success, "02" = failed, "03" = pending
  statusdesc: string;
  statusmsg?: string;
}

export interface KpayWebhookPayload {
  tid: string;
  refid: string;
  momtransactionid?: string;
  payaccount?: string;
  statusid: string;
  statusdesc: string;
}

// ──────────────────────────────────────────────────────────────────
// Constants
// ──────────────────────────────────────────────────────────────────

const KPAY_BASE_URL = 'https://pay.esicia.com/';
const PAYMENT_EXPIRY_MINUTES = 15;

// Mapping currency → provider K-PAY
const CURRENCY_PROVIDER_MAP: Record<string, string> = {
  XAF: 'orange_cmr',
  XOF: 'orange_sen',
  KES: 'airtel_ke',
  UGX: 'mtn_uga',
  RWF: 'mtn_rwa',
  CDF: 'vodacom_cdf',
  SLE: 'orange_sle',
  ZMW: 'airtel_zmb',
};

// Mapping phone prefix → provider K-PAY
const PHONE_PROVIDER_MAP: Array<{ prefix: string; provider: string }> = [
  { prefix: '+237', provider: 'orange_cmr' },   // Cameroun
  { prefix: '+225', provider: 'orange_civ' },    // Côte d'Ivoire
  { prefix: '+221', provider: 'orange_sen' },    // Sénégal
  { prefix: '+254', provider: 'airtel_ke' },     // Kenya
  { prefix: '+250', provider: 'mtn_rwa' },       // Rwanda
  { prefix: '+256', provider: 'mtn_uga' },       // Ouganda
  { prefix: '+229', provider: 'mtn_ben' },       // Bénin
  { prefix: '+243', provider: 'vodacom_cdf' },   // Congo DR
  { prefix: '+241', provider: 'airtel_gab' },    // Gabon
  { prefix: '+242', provider: 'airtel_cog' },    // Congo
  { prefix: '+232', provider: 'orange_sle' },    // Sierra Leone
  { prefix: '+260', provider: 'airtel_zmb' },    // Zambie
];

// Mapping currency → pmethod (payment method)
const CURRENCY_PMETHOD_MAP: Record<string, string> = {
  XAF: 'momo',
  XOF: 'momo',
  KES: 'momo',
  UGX: 'momo',
  RWF: 'momo',
  CDF: 'momo',
  SLE: 'momo',
  ZMW: 'momo',
};

// ──────────────────────────────────────────────────────────────────
// Helper functions
// ──────────────────────────────────────────────────────────────────

/**
 * Get K-PAY settings from the database
 */
export function getKpaySettings(): {
  apiKey: string;
  username: string;
  password: string;
  retailerId: string;
  webhookSecret: string;
  enabled: boolean;
  mode: 'sandbox' | 'live';
  defaultProvider: string;
} {
  return {
    apiKey: getSetting('kpay_api_key') || '',
    username: getSetting('kpay_username') || '',
    password: getSetting('kpay_password') || '',
    retailerId: getSetting('kpay_retailer_id') || '',
    webhookSecret: getSetting('kpay_webhook_secret') || '',
    enabled: getSetting('kpay_enabled') === '1',
    mode: (getSetting('payment_mode') as 'sandbox' | 'live') || 'sandbox',
    defaultProvider: getSetting('kpay_default_provider') || 'auto',
  };
}

/**
 * Resolve the K-PAY provider based on currency and phone number
 */
export function resolveProvider(currency: string, phoneNumber: string): string {
  // Try to match phone prefix first (more specific)
  const normalizedPhone = phoneNumber.replace(/\s/g, '');
  for (const { prefix, provider } of PHONE_PROVIDER_MAP) {
    if (normalizedPhone.startsWith(prefix)) {
      return provider;
    }
  }

  // Fallback to currency mapping
  if (CURRENCY_PROVIDER_MAP[currency]) {
    return CURRENCY_PROVIDER_MAP[currency];
  }

  // Default fallback
  return 'orange_cmr';
}

/**
 * Get the payment method (pmethod) for a currency
 */
export function getPaymentMethod(currency: string): string {
  return CURRENCY_PMETHOD_MAP[currency] || 'momo';
}

/**
 * Mask a phone number for logging (e.g., +237690001234 → +237****1234)
 */
export function maskPhone(phone: string): string {
  if (phone.length <= 8) return '****';
  // Keep first 4 chars and last 4 chars, mask the middle
  const prefix = phone.slice(0, 4);
  const suffix = phone.slice(-4);
  return prefix + '****' + suffix;
}

/**
 * Verify K-PAY webhook signature using HMAC-SHA256
 */
export function verifyKpaySignature(
  payload: string,
  signature: string,
  secret: string
): boolean {
  if (!secret || !signature) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
  try {
    return crypto.timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(expected, 'hex')
    );
  } catch {
    return false;
  }
}

/**
 * Generate a unique reference ID for K-PAY
 */
export function generateRefId(userId: number): string {
  const timestamp = Date.now();
  // C4 sécurité : crypto.randomUUID() au lieu de Math.random() pour des IDs uniques et non prévisibles.
  const random = crypto.randomUUID().replace(/-/g, '').substring(0, 8);
  return `AFD${userId}${timestamp}${random}`.toUpperCase();
}

// ──────────────────────────────────────────────────────────────────
// K-PAY API client
// ──────────────────────────────────────────────────────────────────

/**
 * Call the K-PAY API
 */
async function callKpayApi(
  action: string,
  data: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const settings = getKpaySettings();

  if (!settings.apiKey || !settings.username || !settings.password) {
    throw new Error('Configuration K-PAY incomplète');
  }

  const body = JSON.stringify({ action, ...data });

  // Basic Auth: base64(username:password)
  const authString = Buffer.from(`${settings.username}:${settings.password}`).toString('base64');

  const response = await fetch(KPAY_BASE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Kpay-Key': settings.apiKey,
      'Authorization': `Basic ${authString}`,
    },
    body,
    signal: AbortSignal.timeout(10000), // 10s timeout
  });

  if (!response.ok) {
    throw new Error(`Erreur K-PAY: ${response.status} ${response.statusText}`);
  }

  return response.json() as Promise<Record<string, unknown>>;
}

// ──────────────────────────────────────────────────────────────────
// Core payment functions
// ──────────────────────────────────────────────────────────────────

/**
 * Initiate a payment with K-PAY
 */
export async function initiatePayment(
  req: PaymentInitiateRequest
): Promise<PaymentInitiateResponse> {
  const settings = getKpaySettings();

  if (!settings.enabled) {
    throw new Error('Le paiement est désactivé');
  }

  // Get package
  const pkg = db
    .prepare('SELECT * FROM credit_packages WHERE id = ? AND is_active = 1')
    .get(req.packageId) as { id: number; name: string; credits: number; price: number } | undefined;

  if (!pkg) {
    throw new Error('Package de crédits introuvable');
  }

  // Get user currency
  const currencyRow = db.prepare("SELECT value FROM settings WHERE key = 'currency'").get() as { value: string } | undefined;
  const currency = currencyRow?.value || 'XOF';

  // Generate unique reference
  const refId = generateRefId(req.userId);

  // Resolve provider
  const provider = resolveProvider(currency, req.phoneNumber);
  const pmethod = getPaymentMethod(currency);

  // Create payment order in database
  const info = db.prepare(
    `INSERT INTO payment_orders (user_id, package_id, amount, currency, phone_number, customer_name, status, metadata)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).run(
    req.userId,
    req.packageId,
    pkg.price,
    currency,
    req.phoneNumber,
    req.customerName || null,
    JSON.stringify({ refId, provider, pmethod })
  );

  const orderId = Number(info.lastInsertRowid);

  try {
    // Call K-PAY API
    const result = await callKpayApi('pay', {
      msisdn: req.phoneNumber.replace(/\s/g, ''),
      email: req.email || `user${req.userId}@afrodocs.africa`,
      details: `Achat pack ${pkg.name} (${pkg.credits} crédits)`,
      refid: refId,
      amount: Math.round(pkg.price), // K-PAY expects integer
      currency,
      cname: req.customerName || 'Utilisateur AfroDocs',
      cnumber: String(req.userId),
      pmethod,
      retailerid: settings.retailerId,
      returl: `${getWebhookBaseUrl()}/api/payments/webhook/kpay`,
      redirecturl: `${getFrontendBaseUrl()}/payment/callback`,
    });

    const kpayResult = result as unknown as KpayPaymentResponse;

    if (kpayResult.success === 1) {
      // Update order with K-PAY identifiers
      db.prepare(
        `UPDATE payment_orders 
         SET kpay_payment_id = ?, kpay_tid = ?, kpay_retailer_id = ?, status = 'processing', updated_at = datetime('now')
         WHERE id = ?`
      ).run(refId, kpayResult.tid, settings.retailerId, orderId);

      return {
        orderId,
        kpayRefId: refId,
        status: 'redirect',
        paymentUrl: kpayResult.url,
        amount: pkg.price,
        currency,
      };
    } else {
      // K-PAY returned an error
      db.prepare(
        `UPDATE payment_orders 
         SET status = 'failed', metadata = json_set(metadata, '$.error', ?, '$.retcode', ?), updated_at = datetime('now')
         WHERE id = ?`
      ).run(kpayResult.reply, String(kpayResult.retcode), orderId);

      throw new Error(`Erreur K-PAY: ${kpayResult.reply}`);
    }
  } catch (error) {
    // Update order status on error
    db.prepare(
      `UPDATE payment_orders 
       SET status = 'failed', metadata = json_set(metadata, '$.error', ?), updated_at = datetime('now')
       WHERE id = ?`
    ).run((error as Error).message, orderId);

    throw error;
  }
}

/**
 * Handle K-PAY webhook callback
 */
export async function handleKpayWebhook(
  payload: string,
  signature: string
): Promise<{ handled: boolean; orderId: number }> {
  const settings = getKpaySettings();

  // C3 sécurité : la signature webhook est OBLIGATOIRE.
  // Si le secret n'est pas configuré, on rejette le webhook (évite la fraude).
  if (!settings.webhookSecret) {
    log.error('Webhook rejeté : kpay_webhook_secret non configuré.');
    throw new Error('Webhook non traité : signature non configurée côté serveur');
  }
  if (!verifyKpaySignature(payload, signature, settings.webhookSecret)) {
    log.warn({ refid: JSON.parse(payload).refid }, 'Webhook signature invalide.');
    throw new Error('Signature invalide');
  }

  const data = JSON.parse(payload) as KpayWebhookPayload;
  const { refid, statusid, tid, statusdesc, momtransactionid } = data;

  // Find the payment order
  const order = db
    .prepare('SELECT * FROM payment_orders WHERE kpay_payment_id = ?')
    .get(refid) as {
      id: number;
      user_id: number;
      package_id: number;
      status: string;
      amount: number;
      currency: string;
    } | undefined;

  if (!order) {
    log.warn({ refid }, 'Webhook : commande introuvable.');
    return { handled: false, orderId: 0 };
  }

  // Idempotence: already processed
  if (order.status === 'succeeded' || order.status === 'failed' || order.status === 'cancelled') {
    log.debug({ orderId: order.id, status: order.status }, 'Webhook ignoré (déjà traité).');
    return { handled: false, orderId: order.id };
  }

  const now = new Date().toISOString();

  if (statusid === '01') {
    // Payment successful - credit the user in a transaction
    db.transaction(() => {
      // Update order status
      db.prepare(
        `UPDATE payment_orders 
         SET status = 'succeeded', 
             kpay_tid = ?,
             webhook_received_at = ?,
             webhook_payload = ?,
             paid_at = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(tid, now, payload, now, now, order.id);

      // Get package credits
      const pkg = db
        .prepare('SELECT credits, name FROM credit_packages WHERE id = ?')
        .get(order.package_id) as { credits: number; name: string } | undefined;

      if (pkg) {
        // Credit the user
        db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(pkg.credits, order.user_id);

        // Record transaction
        db.prepare(
          `INSERT INTO transactions (user_id, amount, type, reference, description)
           VALUES (?, ?, 'purchase', ?, ?)`
        ).run(
          order.user_id,
          pkg.credits,
          refid,
          `Achat du pack « ${pkg.name} » (${pkg.credits} crédits, ${order.amount} ${order.currency})`
        );
      }
    })();

    log.info({ orderId: order.id, userId: order.user_id }, 'Webhook : paiement réussi, crédité.');
    return { handled: true, orderId: order.id };
  } else {
    // Payment failed or cancelled
    const newStatus = statusid === '03' ? 'pending' : 'failed';

    db.prepare(
      `UPDATE payment_orders 
       SET status = ?, 
           kpay_tid = ?,
           webhook_received_at = ?,
           webhook_payload = ?,
           metadata = json_set(metadata, '$.statusdesc', ?, '$.momtransactionid', ?),
           updated_at = ?
       WHERE id = ?`
    ).run(newStatus, tid, now, payload, statusdesc, momtransactionid || null, now, order.id);

    log.info({ orderId: order.id, status: newStatus, statusdesc }, 'Webhook : statut mis à jour.');
    return { handled: true, orderId: order.id };
  }
}

/**
 * Get payment status
 */
export function getPaymentStatus(orderId: number, userId: number): PaymentStatus | null {
  const order = db
    .prepare('SELECT * FROM payment_orders WHERE id = ? AND user_id = ?')
    .get(orderId, userId) as {
      id: number;
      status: string;
      kpay_payment_id: string;
      amount: number;
      currency: string;
      paid_at: string | null;
    } | undefined;

  if (!order) return null;

  return {
    orderId: order.id,
    status: order.status as PaymentStatus['status'],
    kpayRefId: order.kpay_payment_id,
    amount: order.amount,
    currency: order.currency,
    paidAt: order.paid_at || undefined,
  };
}

/**
 * Check payment status with K-PAY API
 */
export async function checkKpayStatus(refId: string): Promise<KpayStatusResponse> {
  const result = await callKpayApi('checkstatus', { refid: refId });
  return result as unknown as KpayStatusResponse;
}

/**
 * Expire pending payments older than PAYMENT_EXPIRY_MINUTES
 */
export function expirePendingPayments(): number {
  const cutoff = new Date(Date.now() - PAYMENT_EXPIRY_MINUTES * 60 * 1000).toISOString();

  const result = db.prepare(
    `UPDATE payment_orders 
     SET status = 'cancelled', updated_at = datetime('now')
     WHERE status IN ('pending', 'processing') AND created_at < ?`
  ).run(cutoff);

  if (result.changes > 0) {
    log.info({ count: result.changes }, 'Paiements en attente expirés.');
  }

  return result.changes;
}

/**
 * Get base URL for webhooks (backend URL)
 */
function getWebhookBaseUrl(): string {
  const port = process.env.PORT || '3001';
  return `http://localhost:${port}`;
}

/**
 * Get frontend base URL
 */
function getFrontendBaseUrl(): string {
  return process.env.FRONTEND_URL || 'http://localhost:5173';
}

// ──────────────────────────────────────────────────────────────────
// Admin functions
// ──────────────────────────────────────────────────────────────────

/**
 * List payment orders (admin)
 */
export function listPaymentOrders(filters: {
  status?: string;
  userId?: number;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}): { orders: unknown[]; total: number } {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.status) {
    conditions.push('po.status = ?');
    params.push(filters.status);
  }

  if (filters.userId) {
    conditions.push('po.user_id = ?');
    params.push(filters.userId);
  }

  if (filters.from) {
    conditions.push('po.created_at >= ?');
    params.push(filters.from);
  }

  if (filters.to) {
    conditions.push('po.created_at <= ?');
    params.push(filters.to);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const totalRow = db
    .prepare(`SELECT COUNT(*) as total FROM payment_orders po ${where}`)
    .get(...params) as { total: number };

  const limit = filters.limit || 50;
  const offset = filters.offset || 0;

  const orders = db
    .prepare(
      `SELECT po.*, u.email as user_email, u.name as user_name, cp.name as package_name, cp.credits as package_credits
       FROM payment_orders po
       LEFT JOIN users u ON u.id = po.user_id
       LEFT JOIN credit_packages cp ON cp.id = po.package_id
       ${where}
       ORDER BY po.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  return { orders, total: totalRow.total };
}

/**
 * Get payment statistics (admin)
 */
export function getPaymentStats(): {
  totalCollected: number;
  successRate: number;
  totalOrders: number;
  successfulOrders: number;
  pendingOrders: number;
  failedOrders: number;
  byCountry: Record<string, { count: number; total: number }>;
  byProvider: Record<string, { count: number; total: number }>;
} {
  const stats = db
    .prepare(
      `SELECT 
         COUNT(*) as total,
         SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) as successful,
         SUM(CASE WHEN status = 'pending' OR status = 'processing' THEN 1 ELSE 0 END) as pending,
         SUM(CASE WHEN status = 'failed' OR status = 'cancelled' THEN 1 ELSE 0 END) as failed,
         SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END) as collected
       FROM payment_orders`
    )
    .get() as {
      total: number;
      successful: number;
      pending: number;
      failed: number;
      collected: number;
    };

  const successRate = stats.total > 0 ? (stats.successful / stats.total) * 100 : 0;

  // By country (extract from phone number prefix)
  const byCountryRows = db
    .prepare(
      `SELECT 
         CASE 
           WHEN phone_number LIKE '+237%' THEN 'Cameroun'
           WHEN phone_number LIKE '+225%' THEN 'Côte d''Ivoire'
           WHEN phone_number LIKE '+221%' THEN 'Sénégal'
           WHEN phone_number LIKE '+254%' THEN 'Kenya'
           WHEN phone_number LIKE '+250%' THEN 'Rwanda'
           WHEN phone_number LIKE '+256%' THEN 'Ouganda'
           WHEN phone_number LIKE '+229%' THEN 'Bénin'
           WHEN phone_number LIKE '+243%' THEN 'Congo DR'
           WHEN phone_number LIKE '+241%' THEN 'Gabon'
           WHEN phone_number LIKE '+242%' THEN 'Congo'
           WHEN phone_number LIKE '+232%' THEN 'Sierra Leone'
           WHEN phone_number LIKE '+260%' THEN 'Zambie'
           ELSE 'Autre'
         END as country,
         COUNT(*) as count,
         SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END) as total
       FROM payment_orders
       GROUP BY country`
    )
    .all() as Array<{ country: string; count: number; total: number }>;

  const byCountry: Record<string, { count: number; total: number }> = {};
  for (const row of byCountryRows) {
    byCountry[row.country] = { count: row.count, total: row.total };
  }

  // By provider
  const byProviderRows = db
    .prepare(
      `SELECT 
         json_extract(metadata, '$.provider') as provider,
         COUNT(*) as count,
         SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END) as total
       FROM payment_orders
       GROUP BY provider`
    )
    .all() as Array<{ provider: string; count: number; total: number }>;

  const byProvider: Record<string, { count: number; total: number }> = {};
  for (const row of byProviderRows) {
    const provider = row.provider || 'unknown';
    byProvider[provider] = { count: row.count, total: row.total };
  }

  return {
    totalCollected: stats.collected || 0,
    successRate,
    totalOrders: stats.total,
    successfulOrders: stats.successful,
    pendingOrders: stats.pending,
    failedOrders: stats.failed,
    byCountry,
    byProvider,
  };
}
