import crypto from 'node:crypto';
import { db } from '../db.js';
import { getSetting } from './settings.js';
import { createChildLogger } from './logger.js';
import { paymentOrders, users, creditPackages, transactions } from '../schema.js';
import { eq, and, or, gte, lte, desc, sql, type SQL } from 'drizzle-orm';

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
export async function getKpaySettings(): Promise<{
  apiKey: string;
  username: string;
  password: string;
  retailerId: string;
  webhookSecret: string;
  enabled: boolean;
  mode: 'sandbox' | 'live';
  defaultProvider: string;
}> {
  return {
    apiKey: await getSetting('kpay_api_key') || '',
    username: await getSetting('kpay_username') || '',
    password: await getSetting('kpay_password') || '',
    retailerId: await getSetting('kpay_retailer_id') || '',
    webhookSecret: await getSetting('kpay_webhook_secret') || '',
    enabled: (await getSetting('kpay_enabled')) === '1',
    mode: ((await getSetting('payment_mode')) as 'sandbox' | 'live') || 'sandbox',
    defaultProvider: (await getSetting('kpay_default_provider')) || 'auto',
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
  const settings = await getKpaySettings();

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
  const settings = await getKpaySettings();

  if (!settings.enabled) {
    throw new Error('Le paiement est désactivé');
  }

  // Get package
  const pkg = await db.select().from(creditPackages).where(and(eq(creditPackages.id, req.packageId), eq(creditPackages.is_active, true))).limit(1);

  if (!pkg[0]) {
    throw new Error('Package de crédits introuvable');
  }

  const p = pkg[0];

  // Get user currency
  const currencyRow = await db.select({ value: sql<string>`value` }).from(users).limit(1); // placeholder, currency is in settings
  // Currency comes from settings
  const currencyRow2 = await db.select({ value: sql<string>`value` }).from(sql`settings`).limit(1); // placeholder
  // Simpler: currency from settings table
  const settingsRows = await db.select({ value: sql<string>`value` }).from(sql`settings`).where(eq(sql`key`, 'currency')).limit(1);
  const currency = settingsRows[0]?.value || 'XOF';

  // Generate unique reference
  const refId = generateRefId(req.userId);

  // Resolve provider
  const provider = resolveProvider(currency, req.phoneNumber);
  const pmethod = getPaymentMethod(currency);

  // Create payment order in database
  const insertResult = await db.insert(paymentOrders).values({
    user_id: req.userId,
    package_id: req.packageId,
    amount: p.price,
    currency,
    phone_number: req.phoneNumber,
    customer_name: req.customerName || null,
    status: 'pending',
    metadata: JSON.stringify({ refId, provider, pmethod }),
  }).returning({ id: paymentOrders.id });

  const orderId = insertResult[0].id;

  try {
    // Call K-PAY API
    const result = await callKpayApi('pay', {
      msisdn: req.phoneNumber.replace(/\s/g, ''),
      email: req.email || `user${req.userId}@afrodocs.africa`,
      details: `Achat pack ${p.name} (${p.credits} crédits)`,
      refid: refId,
      amount: Math.round(p.price), // K-PAY expects integer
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
      await db.update(paymentOrders)
        .set({ kpay_payment_id: refId, kpay_tid: kpayResult.tid, kpay_retailer_id: settings.retailerId, status: 'processing', updated_at: new Date() })
        .where(eq(paymentOrders.id, orderId));

      return {
        orderId,
        kpayRefId: refId,
        status: 'redirect',
        paymentUrl: kpayResult.url,
        amount: p.price,
        currency,
      };
    } else {
      // K-PAY returned an error
      await db.update(paymentOrders)
        .set({ status: 'failed', metadata: sql`json_set(metadata, '$.error', ${kpayResult.reply}, '$.retcode', ${String(kpayResult.retcode)})`, updated_at: new Date() })
        .where(eq(paymentOrders.id, orderId));

      throw new Error(`Erreur K-PAY: ${kpayResult.reply}`);
    }
  } catch (error) {
    // Update order status on error
    await db.update(paymentOrders)
      .set({ status: 'failed', metadata: sql`json_set(metadata, '$.error', ${(error as Error).message})`, updated_at: new Date() })
      .where(eq(paymentOrders.id, orderId));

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
  const settings = await getKpaySettings();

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
  const order = await db.select().from(paymentOrders).where(eq(paymentOrders.kpay_payment_id, refid)).limit(1);

  if (!order[0]) {
    log.warn({ refid }, 'Webhook : commande introuvable.');
    return { handled: false, orderId: 0 };
  }

  const o = order[0];

  // Idempotence: already processed
  if (o.status === 'succeeded' || o.status === 'failed' || o.status === 'cancelled') {
    log.debug({ orderId: o.id, status: o.status }, 'Webhook ignoré (déjà traité).');
    return { handled: false, orderId: o.id };
  }

  const now = new Date();

  if (statusid === '01') {
    // Payment successful - credit the user in a transaction
    await db.transaction(async (tx) => {
      // Update order status
      await tx.update(paymentOrders)
        .set({ status: 'succeeded', kpay_tid: tid, webhook_received_at: now, webhook_payload: payload, paid_at: now, updated_at: now })
        .where(eq(paymentOrders.id, o.id));

      // Get package credits
      const pkg = await tx.select({ credits: creditPackages.credits, name: creditPackages.name }).from(creditPackages).where(eq(creditPackages.id, o.package_id)).limit(1);

      if (pkg[0]) {
        // Credit the user
        await tx.update(users).set({ credits: sql`${users.credits} + ${pkg[0].credits}` }).where(eq(users.id, o.user_id));

        // Record transaction
        await tx.insert(transactions).values({
          user_id: o.user_id,
          amount: pkg[0].credits,
          type: 'purchase',
          reference: refid,
          description: `Achat du pack « ${pkg[0].name} » (${pkg[0].credits} crédits, ${o.amount} ${o.currency})`,
        });
      }
    });

    log.info({ orderId: o.id, userId: o.user_id }, 'Webhook : paiement réussi, crédité.');
    return { handled: true, orderId: o.id };
  } else {
    // Payment failed or cancelled
    const newStatus = statusid === '03' ? 'pending' : 'failed';

    await db.update(paymentOrders)
      .set({ status: newStatus, kpay_tid: tid, webhook_received_at: new Date(), webhook_payload: payload, metadata: sql`json_set(metadata, '$.statusdesc', ${statusdesc}, '$.momtransactionid', ${momtransactionid ?? null})`, updated_at: new Date() })
      .where(eq(paymentOrders.id, o.id));

    log.info({ orderId: o.id, status: newStatus, statusdesc }, 'Webhook : statut mis à jour.');
    return { handled: true, orderId: o.id };
  }
}

/**
 * Get payment status
 */
export async function getPaymentStatus(orderId: number, userId: number): Promise<PaymentStatus | null> {
  const order = await db.select().from(paymentOrders).where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.user_id, userId))).limit(1);

  if (!order[0]) return null;

  return {
    orderId: order[0].id,
    status: order[0].status as PaymentStatus['status'],
    kpayRefId: order[0].kpay_payment_id ?? '',
    amount: order[0].amount,
    currency: order[0].currency,
    paidAt: order[0].paid_at ? String(order[0].paid_at) : undefined,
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
export async function expirePendingPayments(): Promise<number> {
  const cutoff = new Date(Date.now() - PAYMENT_EXPIRY_MINUTES * 60 * 1000);

  const result = await db.update(paymentOrders)
    .set({ status: 'cancelled', updated_at: new Date() })
    .where(and(
      or(eq(paymentOrders.status, 'pending'), eq(paymentOrders.status, 'processing')),
      lte(paymentOrders.created_at, cutoff)
    ));

  if ((result.rowCount ?? 0) > 0) {
    log.info({ count: result.rowCount }, 'Paiements en attente expirés.');
  }

  return result.rowCount ?? 0;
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
export async function listPaymentOrders(filters: {
  status?: string;
  userId?: number;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}): Promise<{ orders: unknown[]; total: number }> {
  const conditions: SQL<unknown>[] = [];

  if (filters.status) {
    conditions.push(eq(paymentOrders.status, filters.status));
  }

  if (filters.userId) {
    conditions.push(eq(paymentOrders.user_id, filters.userId));
  }

  if (filters.from) {
    conditions.push(gte(paymentOrders.created_at, new Date(filters.from)));
  }

  if (filters.to) {
    conditions.push(lte(paymentOrders.created_at, new Date(filters.to)));
  }

  const totalRow = await db.select({ total: sql<number>`COUNT(*)`.mapWith(Number) }).from(paymentOrders).where(conditions.length > 0 ? and(...conditions) : sql`true`);

  const limit = filters.limit || 50;
  const offset = filters.offset || 0;

  const orders = await db.select({
    id: paymentOrders.id,
    user_id: paymentOrders.user_id,
    package_id: paymentOrders.package_id,
    kpay_payment_id: paymentOrders.kpay_payment_id,
    kpay_tid: paymentOrders.kpay_tid,
    kpay_retailer_id: paymentOrders.kpay_retailer_id,
    amount: paymentOrders.amount,
    currency: paymentOrders.currency,
    phone_number: paymentOrders.phone_number,
    customer_name: paymentOrders.customer_name,
    status: paymentOrders.status,
    webhook_received_at: paymentOrders.webhook_received_at,
    webhook_payload: paymentOrders.webhook_payload,
    metadata: paymentOrders.metadata,
    created_at: paymentOrders.created_at,
    updated_at: paymentOrders.updated_at,
    paid_at: paymentOrders.paid_at,
    user_email: users.email,
    user_name: users.name,
    package_name: creditPackages.name,
    package_credits: creditPackages.credits,
  })
    .from(paymentOrders)
    .leftJoin(users, eq(users.id, paymentOrders.user_id))
    .leftJoin(creditPackages, eq(creditPackages.id, paymentOrders.package_id))
    .where(conditions.length > 0 ? and(...conditions) : sql`true`)
    .orderBy(desc(paymentOrders.id))
    .limit(limit)
    .offset(offset);

  return { orders, total: totalRow[0]?.total ?? 0 };
}

/**
 * Get payment statistics (admin)
 */
export async function getPaymentStats(): Promise<{
  totalCollected: number;
  successRate: number;
  totalOrders: number;
  successfulOrders: number;
  pendingOrders: number;
  failedOrders: number;
  byCountry: Record<string, { count: number; total: number }>;
  byProvider: Record<string, { count: number; total: number }>;
}> {
  const stats = await db.select({
    total: sql<number>`COUNT(*)`.mapWith(Number),
    successful: sql<number>`SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END)`.mapWith(Number),
    pending: sql<number>`SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END)`.mapWith(Number),
    failed: sql<number>`SUM(CASE WHEN status IN ('failed', 'cancelled') THEN 1 ELSE 0 END)`.mapWith(Number),
    collected: sql<number>`SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END)`.mapWith(Number),
  }).from(paymentOrders);

  const total = stats[0]?.total ?? 0;
  const successful = stats[0]?.successful ?? 0;
  const pending = stats[0]?.pending ?? 0;
  const failed = stats[0]?.failed ?? 0;
  const collected = stats[0]?.collected ?? 0;

  const successRate = total > 0 ? (successful / total) * 100 : 0;

  // By country (extract from phone number prefix)
  const byCountryRows = await db.select({
    country: sql<string>`CASE
      WHEN phone_number LIKE '+237%' THEN 'Cameroun'
      WHEN phone_number LIKE '+225%' THEN 'Côte d'Ivoire'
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
    END`.mapWith(String),
    count: sql<number>`COUNT(*)`.mapWith(Number),
    total: sql<number>`SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END)`.mapWith(Number),
  }).from(paymentOrders).groupBy(sql`CASE
      WHEN phone_number LIKE '+237%' THEN 'Cameroun'
      WHEN phone_number LIKE '+225%' THEN 'Côte d'Ivoire'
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
    END`);

  const byCountry: Record<string, { count: number; total: number }> = {};
  for (const row of byCountryRows) {
    byCountry[row.country] = { count: row.count, total: row.total };
  }

  // By provider
  const byProviderRows = await db.select({
    provider: sql<string>`json_extract(metadata, '$.provider')`.mapWith(String),
    count: sql<number>`COUNT(*)`.mapWith(Number),
    total: sql<number>`SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END)`.mapWith(Number),
  }).from(paymentOrders).groupBy(sql`json_extract(metadata, '$.provider')`);

  const byProvider: Record<string, { count: number; total: number }> = {};
  for (const row of byProviderRows) {
    const provider = row.provider || 'unknown';
    byProvider[provider] = { count: row.count, total: row.total };
  }

  return {
    totalCollected: collected,
    successRate,
    totalOrders: total,
    successfulOrders: successful,
    pendingOrders: pending,
    failedOrders: failed,
    byCountry,
    byProvider,
  };
}
