import crypto from 'node:crypto';
import { db } from '../db.js';
import { getSetting } from './settings.js';
import { config } from '../config.js';
import { createChildLogger } from './logger.js';
import { paymentOrders, users, creditPackages, transactions } from '../schema.js';
import { eq, and, ne, inArray, gte, lte, desc, sql, type SQL } from 'drizzle-orm';

const log = createChildLogger('payment');

/** Fusionne des clés dans la colonne jsonb `metadata` (équivalent PostgreSQL de json_set). */
function mergeMetadata(patch: Record<string, unknown>): SQL {
  return sql`${paymentOrders.metadata} || ${JSON.stringify(patch)}::jsonb`;
}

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
/** Statuts d'une commande dont l'issue n'est pas encore connue. */
const OPEN_STATUSES = ['pending', 'processing'];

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
  // K-PAY attend un entier : la commande enregistre le montant réellement demandé.
  const amount = Math.round(p.price);
  if (amount <= 0) {
    throw new Error('Ce pack ne peut pas être payé : prix nul');
  }

  // Sans adresse publique, K-PAY ne pourrait pas confirmer le paiement : ne pas débiter le client.
  const publicUrl = getPublicBaseUrl();

  // Currency comes from settings
  const currency = (await getSetting('currency')) || 'XOF';

  // Generate unique reference
  const refId = generateRefId(req.userId);

  // Resolve provider
  const provider = resolveProvider(currency, req.phoneNumber);
  const pmethod = getPaymentMethod(currency);

  // Create payment order in database
  const insertResult = await db.insert(paymentOrders).values({
    user_id: req.userId,
    package_id: req.packageId,
    // Posé dès maintenant : la confirmation peut arriver avant la réponse à l'appel ci-dessous.
    kpay_payment_id: refId,
    amount,
    currency,
    phone_number: req.phoneNumber,
    customer_name: req.customerName || null,
    status: 'pending',
    // `credits` et `packageName` figent l'achat : le pack peut changer avant la confirmation.
    metadata: { refId, provider, pmethod, credits: p.credits, packageName: p.name },
  }).returning({ id: paymentOrders.id });

  const orderId = insertResult[0].id;

  try {
    // Call K-PAY API
    const result = await callKpayApi('pay', {
      msisdn: req.phoneNumber.replace(/\s/g, ''),
      email: req.email || `user${req.userId}@binndi.com`,
      details: `Achat pack ${p.name} (${p.credits} crédits)`,
      refid: refId,
      amount,
      currency,
      cname: req.customerName || 'Utilisateur Binndi',
      cnumber: String(req.userId),
      pmethod,
      retailerid: settings.retailerId,
      returl: `${publicUrl}/api/payments/webhook/kpay`,
      redirecturl: `${publicUrl}/profile`,
    });

    const kpayResult = result as unknown as KpayPaymentResponse;

    if (kpayResult.success === 1) {
      // Update order with K-PAY identifiers
      await db.update(paymentOrders)
        .set({ kpay_tid: kpayResult.tid, kpay_retailer_id: settings.retailerId, updated_at: new Date() })
        .where(eq(paymentOrders.id, orderId));
      // Ne pas écraser une confirmation déjà reçue.
      await db.update(paymentOrders)
        .set({ status: 'processing' })
        .where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.status, 'pending')));

      return {
        orderId,
        kpayRefId: refId,
        status: 'redirect',
        paymentUrl: kpayResult.url,
        amount,
        currency,
      };
    } else {
      // K-PAY returned an error
      await db.update(paymentOrders)
        .set({ metadata: mergeMetadata({ retcode: String(kpayResult.retcode) }) })
        .where(eq(paymentOrders.id, orderId));

      throw new Error(`Erreur K-PAY: ${kpayResult.reply}`);
    }
  } catch (error) {
    // Un délai dépassé ne dit pas si K-PAY a reçu la demande : une confirmation
    // ultérieure créditera quand même le client (voir settlePayment).
    await db.update(paymentOrders)
      .set({ status: 'failed', metadata: mergeMetadata({ error: (error as Error).message }), updated_at: new Date() })
      .where(and(eq(paymentOrders.id, orderId), inArray(paymentOrders.status, OPEN_STATUSES)));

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

  const handled = await settlePayment(order[0], {
    statusid,
    statusdesc,
    tid,
    momtransactionid,
    webhookPayload: data,
  });
  return { handled, orderId: order[0].id };
}

/**
 * Applique à une commande l'issue annoncée par K-PAY (webhook ou vérification).
 * Retourne true si la commande a changé.
 *
 * Un succès l'emporte sur `failed` et `cancelled` : le client a été débité, même si la
 * commande avait expiré entre-temps. Il n'est appliqué qu'une fois : l'UPDATE conditionnel
 * verrouille la ligne, donc de deux confirmations simultanées une seule crédite.
 */
async function settlePayment(
  order: typeof paymentOrders.$inferSelect,
  outcome: { statusid: string; statusdesc?: string; tid?: string; momtransactionid?: string; webhookPayload?: KpayWebhookPayload }
): Promise<boolean> {
  const now = new Date();
  const common = {
    kpay_tid: outcome.tid ?? order.kpay_tid,
    ...(outcome.webhookPayload ? { webhook_received_at: now, webhook_payload: outcome.webhookPayload } : {}),
    metadata: mergeMetadata({ statusdesc: outcome.statusdesc ?? null, momtransactionid: outcome.momtransactionid ?? null }),
    updated_at: now,
  };

  if (outcome.statusid === '01') {
    const credited = await db.transaction(async (tx) => {
      const claimed = await tx.update(paymentOrders)
        .set({ ...common, status: 'succeeded', paid_at: now })
        .where(and(eq(paymentOrders.id, order.id), ne(paymentOrders.status, 'succeeded')))
        .returning({ id: paymentOrders.id });
      if (claimed.length === 0) return false;

      const pack = await purchasedPack(tx, order);
      await tx.update(users).set({ credits: sql`${users.credits} + ${pack.credits}` }).where(eq(users.id, order.user_id));
      await tx.insert(transactions).values({
        user_id: order.user_id,
        amount: pack.credits,
        type: 'purchase',
        reference: order.kpay_payment_id,
        description: `Achat du pack « ${pack.name} » (${pack.credits} crédits, ${order.amount} ${order.currency})`,
      });
      return true;
    });
    if (credited) log.info({ orderId: order.id, userId: order.user_id, previousStatus: order.status }, 'Paiement réussi, crédité.');
    return credited;
  }

  // Seul « 02 » est un échec. Un statut en attente ou inconnu laisse la commande ouverte.
  const failed = outcome.statusid === '02';
  if (!failed && outcome.statusid !== '03') {
    log.warn({ orderId: order.id, statusid: outcome.statusid }, 'Statut K-PAY inconnu, commande laissée en attente.');
  }
  const updated = await db.update(paymentOrders)
    .set({ ...common, ...(failed ? { status: 'failed' } : {}) })
    .where(and(eq(paymentOrders.id, order.id), inArray(paymentOrders.status, OPEN_STATUSES)))
    .returning({ id: paymentOrders.id });
  if (updated.length > 0) log.info({ orderId: order.id, failed, statusdesc: outcome.statusdesc }, 'Statut du paiement mis à jour.');
  return updated.length > 0;
}

/** Pack acheté : figé dans la commande, ou lu en base pour les commandes plus anciennes. */
async function purchasedPack(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  order: typeof paymentOrders.$inferSelect
): Promise<{ credits: number; name: string }> {
  const meta = order.metadata as { credits?: unknown; packageName?: unknown } | null;
  if (typeof meta?.credits === 'number') {
    return { credits: meta.credits, name: String(meta.packageName ?? '') };
  }
  const pkg = await tx.select({ credits: creditPackages.credits, name: creditPackages.name }).from(creditPackages).where(eq(creditPackages.id, order.package_id)).limit(1);
  // Lever annule la transaction : la commande reste à traiter au lieu d'être close sans crédit.
  if (!pkg[0]) throw new Error(`Commande ${order.id} payée mais pack ${order.package_id} introuvable`);
  return pkg[0];
}

/**
 * Interroge K-PAY sur une commande et applique la réponse. Rattrape un webhook perdu.
 */
export async function reconcilePayment(orderId: number): Promise<boolean> {
  const order = await db.select().from(paymentOrders).where(eq(paymentOrders.id, orderId)).limit(1);
  if (!order[0]?.kpay_payment_id || order[0].status === 'succeeded') return false;
  const remote = await checkKpayStatus(order[0].kpay_payment_id);
  if (remote.refid !== order[0].kpay_payment_id) {
    log.warn({ orderId, refid: remote.refid }, 'Vérification K-PAY ignorée : référence différente.');
    return false;
  }
  return settlePayment(order[0], remote);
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
 * Annule les commandes sans issue après PAYMENT_EXPIRY_MINUTES. Chacune est d'abord
 * vérifiée auprès de K-PAY : un client débité dont le webhook s'est perdu est crédité.
 * Retourne le nombre de commandes annulées.
 */
export async function expirePendingPayments(): Promise<number> {
  const cutoff = new Date(Date.now() - PAYMENT_EXPIRY_MINUTES * 60 * 1000);
  const stale = await db.select({ id: paymentOrders.id }).from(paymentOrders)
    .where(and(inArray(paymentOrders.status, OPEN_STATUSES), lte(paymentOrders.created_at, cutoff)))
    .orderBy(paymentOrders.id)
    .limit(50);

  let expired = 0;
  for (const { id } of stale) {
    try {
      await reconcilePayment(id);
    } catch (error) {
      log.warn({ orderId: id, err: (error as Error).message }, 'Vérification K-PAY impossible avant expiration.');
    }
    const result = await db.update(paymentOrders)
      .set({ status: 'cancelled', updated_at: new Date() })
      .where(and(eq(paymentOrders.id, id), inArray(paymentOrders.status, OPEN_STATUSES)));
    expired += result.rowCount ?? 0;
  }

  if (expired > 0) log.info({ count: expired }, 'Paiements en attente expirés.');
  return expired;
}

/**
 * Adresse publique de l'application : l'API et l'interface partagent la même origine.
 */
function getPublicBaseUrl(): string {
  if (config.publicUrl) return config.publicUrl;
  if (config.nodeEnv === 'production') {
    throw new Error('Configuration K-PAY incomplète : PUBLIC_URL absente');
  }
  return `http://localhost:${config.port}`;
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
    successful: sql<number>`COALESCE(SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    pending: sql<number>`COALESCE(SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    failed: sql<number>`COALESCE(SUM(CASE WHEN status IN ('failed', 'cancelled') THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    collected: sql<number>`COALESCE(SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END), 0)`.mapWith(Number),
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
    END`.mapWith(String),
    count: sql<number>`COUNT(*)`.mapWith(Number),
    total: sql<number>`COALESCE(SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END), 0)`.mapWith(Number),
  }).from(paymentOrders).groupBy(sql`CASE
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
    END`);

  const byCountry: Record<string, { count: number; total: number }> = {};
  for (const row of byCountryRows) {
    byCountry[row.country] = { count: row.count, total: row.total };
  }

  // By provider
  const byProviderRows = await db.select({
    provider: sql<string>`${paymentOrders.metadata}->>'provider'`.mapWith(String),
    count: sql<number>`COUNT(*)`.mapWith(Number),
    total: sql<number>`COALESCE(SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END), 0)`.mapWith(Number),
  }).from(paymentOrders).groupBy(sql`${paymentOrders.metadata}->>'provider'`);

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
