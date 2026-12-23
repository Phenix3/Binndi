/**
 * Paiements K-PAY : un paiement confirmé crédite le client une fois, et une seule.
 * L'API K-PAY est simulée ; la base est réelle (voir scripts/runSuites.mjs).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { db, closePool } from '../src/db.js';
import { creditPackages, paymentOrders, transactions, users } from '../src/schema.js';
import { setSetting } from '../src/services/settings.js';
import { expirePendingPayments, getPaymentStats, handleKpayWebhook, initiatePayment } from '../src/services/payment.js';

const SECRET = 'secret_webhook_de_test';
const realFetch = globalThis.fetch;

type KpayCall = { action: string; refid: string; amount?: number; returl?: string };
let kpay: (call: KpayCall) => unknown | Promise<unknown>;
let calls: KpayCall[] = [];
let userId = 0;
let packageId = 0;

const accepted = (call: KpayCall) => ({ success: 1, reply: 'PENDING', url: 'https://pay.example/x', tid: 'TID1', refid: call.refid, retcode: 0 });
const pendingStatus = (call: KpayCall) => ({ tid: 'TID1', refid: call.refid, statusid: '03', statusdesc: 'Pending' });

function webhook(refid: string, statusid: string) {
  const payload = JSON.stringify({ tid: 'TID1', refid, statusid, statusdesc: 'x', momtransactionid: 'MOM1' });
  return handleKpayWebhook(payload, crypto.createHmac('sha256', SECRET).update(payload).digest('hex'));
}

const pay = () => initiatePayment({ userId, packageId, phoneNumber: '+237690001234' });
const credits = async () => (await db.select().from(users).where(eq(users.id, userId)))[0].credits;
const order = async (id: number) => (await db.select().from(paymentOrders).where(eq(paymentOrders.id, id)))[0];
const purchases = async () => db.select().from(transactions).where(eq(transactions.user_id, userId));
const makeOld = (id: number) =>
  db.update(paymentOrders).set({ created_at: new Date(Date.now() - 20 * 60_000) }).where(eq(paymentOrders.id, id));

before(async () => {
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const call = JSON.parse(String(init?.body)) as KpayCall;
    calls.push(call);
    return new Response(JSON.stringify(await kpay(call)), { status: 200 });
  }) as typeof fetch;
  await setSetting('kpay_enabled', '1');
  await setSetting('kpay_api_key', 'k');
  await setSetting('kpay_username', 'u');
  await setSetting('kpay_password', 'p');
  await setSetting('kpay_webhook_secret', SECRET);
});

beforeEach(async () => {
  calls = [];
  kpay = (call) => (call.action === 'pay' ? accepted(call) : pendingStatus(call));
  const suffix = crypto.randomUUID();
  [{ id: userId }] = await db.insert(users).values({ email: `${suffix}@example.com`, name: 'Client', password_hash: 'x', credits: 0 }).returning({ id: users.id });
  [{ id: packageId }] = await db.insert(creditPackages).values({ name: `Pack ${suffix}`, credits: 50, price: 1000 }).returning({ id: creditPackages.id });
});

after(async () => {
  globalThis.fetch = realFetch;
  await closePool();
});

test('paiement confirmé : crédits ajoutés et achat enregistré', async () => {
  const { orderId, kpayRefId } = await pay();
  assert.equal((await webhook(kpayRefId, '01')).handled, true);
  assert.equal(await credits(), 50);
  assert.equal((await order(orderId)).status, 'succeeded');
  assert.equal((await purchases()).length, 1);
});

test('confirmations simultanées : un seul crédit', async () => {
  const { kpayRefId } = await pay();
  await Promise.all(Array.from({ length: 8 }, () => webhook(kpayRefId, '01')));
  assert.equal(await credits(), 50);
  assert.equal((await purchases()).length, 1);
});

test('confirmation reçue avant la réponse de K-PAY : crédit conservé', async () => {
  kpay = async (call) => {
    if (call.action === 'pay') await webhook(call.refid, '01');
    return accepted(call);
  };
  const { orderId } = await pay();
  assert.equal(await credits(), 50);
  assert.equal((await order(orderId)).status, 'succeeded');
});

test('confirmation après expiration de la commande : le client est crédité', async () => {
  const { orderId, kpayRefId } = await pay();
  await makeOld(orderId);
  await expirePendingPayments();
  assert.equal((await order(orderId)).status, 'cancelled');
  await webhook(kpayRefId, '01');
  assert.equal(await credits(), 50);
  assert.equal((await order(orderId)).status, 'succeeded');
});

test('K-PAY injoignable puis paiement confirmé : le client est crédité', async () => {
  let refid = '';
  kpay = (call) => {
    refid = call.refid;
    throw new Error('délai dépassé');
  };
  await assert.rejects(pay());
  await webhook(refid, '01');
  assert.equal(await credits(), 50);
});

test('webhook perdu : la commande est vérifiée auprès de K-PAY avant d’expirer', async () => {
  const { orderId } = await pay();
  await makeOld(orderId);
  kpay = (call) => ({ ...pendingStatus(call), statusid: '01' });
  await expirePendingPayments();
  assert.equal(await credits(), 50);
  assert.equal((await order(orderId)).status, 'succeeded');
});

test('une vérification portant sur une autre commande ne crédite pas', async () => {
  const { orderId } = await pay();
  await makeOld(orderId);
  kpay = () => ({ tid: 'X', refid: 'AUTRE', statusid: '01', statusdesc: '' });
  await expirePendingPayments();
  assert.equal(await credits(), 0);
});

test('pack modifié puis supprimé après le paiement : crédits achetés respectés', async () => {
  const { kpayRefId } = await pay();
  await db.update(creditPackages).set({ credits: 5 }).where(eq(creditPackages.id, packageId));
  await db.delete(creditPackages).where(eq(creditPackages.id, packageId));
  await webhook(kpayRefId, '01');
  assert.equal(await credits(), 50);
});

test('échec puis statut inconnu : aucun crédit, et un succès n’est jamais annulé', async () => {
  const first = await pay();
  await webhook(first.kpayRefId, '02');
  assert.equal((await order(first.orderId)).status, 'failed');
  const second = await pay();
  await webhook(second.kpayRefId, '99');
  assert.equal((await order(second.orderId)).status, 'processing');
  assert.equal(await credits(), 0);
  await webhook(second.kpayRefId, '01');
  await webhook(second.kpayRefId, '02');
  assert.equal((await order(second.orderId)).status, 'succeeded');
  assert.equal(await credits(), 50);
});

test('un pack gratuit ne passe pas par le paiement', async () => {
  await db.update(creditPackages).set({ price: 0 }).where(eq(creditPackages.id, packageId));
  await assert.rejects(pay());
  assert.equal(calls.length, 0);
});

test('statistiques : ventilation par opérateur', async () => {
  const { kpayRefId } = await pay();
  await webhook(kpayRefId, '01');
  const stats = await getPaymentStats();
  assert.ok(stats.byProvider.orange_cmr?.total >= 1000, JSON.stringify(stats.byProvider));
});

test('une commande récente n’expire pas, quel que soit le fuseau du serveur', async () => {
  const { orderId } = await pay();
  await expirePendingPayments();
  assert.equal((await order(orderId)).status, 'processing');
  const drift = Math.abs(Date.now() - (await order(orderId)).created_at.getTime());
  assert.ok(drift < 60_000, `created_at décalé de ${Math.round(drift / 60_000)} min`);
});

test('packs par défaut : K-PAY reçoit le prix affiché, en FCFA', async () => {
  const packs = (await db.select().from(creditPackages).orderBy(creditPackages.id)).filter((p) => !p.name.startsWith('Pack '));
  for (const pack of packs) {
    await initiatePayment({ userId, packageId: pack.id, phoneNumber: '+237690001234' });
  }
  assert.deepEqual(calls.map((c) => c.amount), [3200, 9800, 21600, 65500]);
  const orders = await db.select().from(paymentOrders).where(eq(paymentOrders.user_id, userId)).orderBy(paymentOrders.id);
  assert.deepEqual(orders.map((o) => [o.amount, o.currency]), [[3200, 'XOF'], [9800, 'XOF'], [21600, 'XOF'], [65500, 'XOF']]);
});
