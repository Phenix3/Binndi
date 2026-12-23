/**
 * Vérifications du service de paiement K-PAY — sans clé API.
 *
 * Lancement : cd backend && npx tsx scripts/verifyPayment.ts
 *
 * Cas 1-11 : fonctions pures (resolveProvider, verifySignature, maskPhone).
 * Cas 12-15 : opérations DB (idempotence, crédit, webhook).
 */
import crypto from 'node:crypto';
import { db } from './lib/testDb.js';
import {
  resolveProvider,
  verifyKpaySignature,
  maskPhone,
  getPaymentMethod,
  generateRefId,
  getPaymentStatus,
  handleKpayWebhook,
} from '../src/services/payment.js';

let failures = 0;
let count = 0;
function check(cond: boolean, label: string) {
  count++;
  if (cond) {
    console.log(`  ✅ ${label}`);
  } else {
    failures++;
    console.log(`  ❌ ${label}`);
  }
}

// ──────────────────────────────────────────────────────────────────
// Setup: create test fixtures
// ──────────────────────────────────────────────────────────────────

// Secret webhook utilisé pour signer les payloads des cas 14-15 (C3 : signature OBLIGATOIRE).
const TEST_WEBHOOK_SECRET = 'test_webhook_secret_verify_payment';

// Ensure settings exist for payment. INSERT OR IGNORE = jamais de clobber d'une
// config réelle (ex. base de dev) ; sur une base neuve (CI), les valeurs de test
// sont posées — y compris kpay_webhook_secret, absent du seed (chaîne vide).
await db.prepare("INSERT INTO settings (key, value) VALUES ('kpay_enabled', '1') ON CONFLICT (key) DO NOTHING").run();
await db.prepare("INSERT INTO settings (key, value) VALUES ('payment_mode', 'sandbox') ON CONFLICT (key) DO NOTHING").run();
await db.prepare("INSERT INTO settings (key, value) VALUES ('kpay_api_key', 'test_key') ON CONFLICT (key) DO NOTHING").run();
await db.prepare("INSERT INTO settings (key, value) VALUES ('kpay_username', 'test_user') ON CONFLICT (key) DO NOTHING").run();
await db.prepare("INSERT INTO settings (key, value) VALUES ('kpay_password', 'test_pass') ON CONFLICT (key) DO NOTHING").run();
await db.prepare("INSERT INTO settings (key, value) VALUES ('kpay_retailer_id', 'retailer_123') ON CONFLICT (key) DO NOTHING").run();
await db.prepare("INSERT INTO settings (key, value) VALUES ('kpay_webhook_secret', ?) ON CONFLICT (key) DO NOTHING").run(TEST_WEBHOOK_SECRET);

// Le secret de test DOIT être celui-ci pour signer les cas 14-15 : on sauvegarde la
// valeur éventuellement configurée (chiffrement AES transparent — la chaîne `enc:...`
// round-trige telle quelle) et on la restaure dans le cleanup final.
const prevWebhookSecret = (await db.prepare("SELECT value FROM settings WHERE key = 'kpay_webhook_secret'").get() as { value: string } | undefined)?.value ?? null;
await db.prepare("UPDATE settings SET value = ? WHERE key = 'kpay_webhook_secret'").run(TEST_WEBHOOK_SECRET);

// Ensure test user exists
const testUser = await db.prepare("SELECT id FROM users WHERE email = 'test-payment@example.com'").get() as { id: number } | undefined;
let testUserId = testUser?.id;
if (!testUserId) {
  const info = await db.prepare("INSERT INTO users (email, name, password_hash, role, credits) VALUES ('test-payment@example.com', 'Test User', 'hash', 'user', 0)").run();
  testUserId = Number(info.lastInsertRowid);
}

// Ensure test package exists
const testPkg = await db.prepare("SELECT id FROM credit_packages WHERE name = 'Test Package'").get() as { id: number } | undefined;
let testPkgId = testPkg?.id;
if (!testPkgId) {
  const info = await db.prepare("INSERT INTO credit_packages (name, description, credits, price, is_active) VALUES ('Test Package', 'Test', 50, 1000, true)").run();
  testPkgId = Number(info.lastInsertRowid);
}

// ──────────────────────────────────────────────────────────────────
// Cas 1-6 : resolveProvider
// ──────────────────────────────────────────────────────────────────

console.log('— Cas 1 : resolveProvider XAF + Cameroun → orange_cmr —');
{
  const provider = resolveProvider('XAF', '+237690001234');
  check(provider === 'orange_cmr', `got ${provider}`);
}

console.log('— Cas 2 : resolveProvider KES + Kenya → airtel_ke —');
{
  const provider = resolveProvider('KES', '+254700000000');
  check(provider === 'airtel_ke', `got ${provider}`);
}

console.log('— Cas 3 : resolveProvider XOF + Sénégal → orange_sen —');
{
  const provider = resolveProvider('XOF', '+221770000000');
  check(provider === 'orange_sen', `got ${provider}`);
}

console.log('— Cas 4 : resolveProvider UGX + Ouganda → mtn_uga —');
{
  const provider = resolveProvider('UGX', '+256700000000');
  check(provider === 'mtn_uga', `got ${provider}`);
}

console.log('— Cas 5 : resolveProvider RWF + Rwanda → mtn_rwa —');
{
  const provider = resolveProvider('RWF', '+250700000000');
  check(provider === 'mtn_rwa', `got ${provider}`);
}

console.log('— Cas 6 : resolveProvider XAF + inconnu → fallback orange_cmr —');
{
  const provider = resolveProvider('XAF', '+1234');
  check(provider === 'orange_cmr', `got ${provider}`);
}

// ──────────────────────────────────────────────────────────────────
// Cas 7-9 : verifyKpaySignature
// ──────────────────────────────────────────────────────────────────

console.log('— Cas 7 : verifyKpaySignature valide → true —');
{
  const payload = '{"tid":"123","refid":"ORDER123","statusid":"01"}';
  const secret = 'my_webhook_secret';
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const result = verifyKpaySignature(payload, signature, secret);
  check(result === true, `got ${result}`);
}

console.log('— Cas 8 : verifyKpaySignature invalide → false —');
{
  const payload = '{"tid":"123","refid":"ORDER123","statusid":"01"}';
  const secret = 'my_webhook_secret';
  const result = verifyKpaySignature(payload, 'invalid_signature_hex', secret);
  check(result === false, `got ${result}`);
}

console.log('— Cas 9 : verifyKpaySignature vide → false —');
{
  const result = verifyKpaySignature('', '', '');
  check(result === false, `got ${result}`);
}

// ──────────────────────────────────────────────────────────────────
// Cas 10-11 : maskPhone + getPaymentMethod
// ──────────────────────────────────────────────────────────────────

console.log('— Cas 10 : maskPhone —');
{
  check(maskPhone('+237690001234') === '+237****1234', `got ${maskPhone('+237690001234')}`);
  check(maskPhone('0690001234') === '0690****1234', `got ${maskPhone('0690001234')}`);
  check(maskPhone('1234') === '****', `got ${maskPhone('1234')}`);
}

console.log('— Cas 11 : getPaymentMethod —');
{
  check(getPaymentMethod('XAF') === 'momo', `XAF → ${getPaymentMethod('XAF')}`);
  check(getPaymentMethod('KES') === 'momo', `KES → ${getPaymentMethod('KES')}`);
  check(getPaymentMethod('USD') === 'momo', `USD fallback → ${getPaymentMethod('USD')}`);
}

// ──────────────────────────────────────────────────────────────────
// Cas 12-13 : getPaymentStatus
// ──────────────────────────────────────────────────────────────────

console.log('— Cas 12 : getPaymentStatus commande existante —');
{
  // Create a test payment order
  const info = await db.prepare(
    `INSERT INTO payment_orders (user_id, package_id, amount, currency, phone_number, status)
     VALUES (?, ?, 1000, 'XAF', '+237690001234', 'pending')`
  ).run(testUserId, testPkgId);
  const orderId = Number(info.lastInsertRowid);

  const status = await getPaymentStatus(orderId, testUserId);
  check(status !== null, 'status non null');
  check(status?.status === 'pending', `status pending (got ${status?.status})`);
  check(status?.amount === 1000, `amount 1000 (got ${status?.amount})`);

  // Cleanup
  await db.prepare('DELETE FROM payment_orders WHERE id = ?').run(orderId);
}

console.log('— Cas 13 : getPaymentStatus commande d\'un autre user → null —');
{
  const info = await db.prepare(
    `INSERT INTO payment_orders (user_id, package_id, amount, currency, phone_number, status)
     VALUES (?, ?, 1000, 'XAF', '+237690001234', 'pending')`
  ).run(testUserId, testPkgId);
  const orderId = Number(info.lastInsertRowid);

  const status = await getPaymentStatus(orderId, testUserId + 999);
  check(status === null, 'null pour autre user');

  // Cleanup
  await db.prepare('DELETE FROM payment_orders WHERE id = ?').run(orderId);
}

// ──────────────────────────────────────────────────────────────────
// Cas 14-15 : handleKpayWebhook
// ──────────────────────────────────────────────────────────────────

console.log('— Cas 14 : webhook succeeded → crédit —');
{
  // Create a test payment order
  const refId = `AFD${testUserId}${Date.now()}TEST14`;
  const info = await db.prepare(
    `INSERT INTO payment_orders (user_id, package_id, amount, currency, phone_number, status, kpay_payment_id)
     VALUES (?, ?, 1000, 'XAF', '+237690001234', 'processing', ?)`
  ).run(testUserId, testPkgId, refId);
  const orderId = Number(info.lastInsertRowid);

  // Get initial credits
  const initialCredits = (await db.prepare('SELECT credits FROM users WHERE id = ?').get(testUserId) as { credits: number }).credits;

  // Simulate webhook payload
  const webhookPayload = JSON.stringify({
    tid: 'TID123456',
    refid: refId,
    momtransactionid: 'MOM789',
    payaccount: '+237690001234',
    statusid: '01',
    statusdesc: 'Successfully processed transaction.',
  });

  // C3 : signature HMAC obligatoire — on signe avec le secret de test.
  const signature = crypto.createHmac('sha256', TEST_WEBHOOK_SECRET).update(webhookPayload).digest('hex');
  const result = await handleKpayWebhook(webhookPayload, signature);

  check(result.handled === true, 'handled true');
  check(result.orderId === orderId, `orderId ${orderId} (got ${result.orderId})`);

  // Check order status
  const order = await db.prepare('SELECT * FROM payment_orders WHERE id = ?').get(orderId) as { status: string; paid_at: string | null };
  check(order.status === 'succeeded', `order status succeeded (got ${order.status})`);
  check(order.paid_at !== null, 'paid_at set');

  // Check credits increased
  const finalCredits = (await db.prepare('SELECT credits FROM users WHERE id = ?').get(testUserId) as { credits: number }).credits;
  check(finalCredits === initialCredits + 50, `credits ${initialCredits + 50} (got ${finalCredits})`);

  // Check transaction recorded
  const txn = await db.prepare("SELECT * FROM transactions WHERE reference = ?").get(refId) as { amount: number; type: string } | undefined;
  check(txn !== undefined, 'transaction enregistrée');
  check(txn?.amount === 50, `transaction amount 50 (got ${txn?.amount})`);
  check(txn?.type === 'purchase', `transaction type purchase (got ${txn?.type})`);

  // Cleanup
  await db.prepare('DELETE FROM payment_orders WHERE id = ?').run(orderId);
  await db.prepare("DELETE FROM transactions WHERE reference = ?").run(refId);
  await db.prepare('UPDATE users SET credits = ? WHERE id = ?').run(initialCredits, testUserId);
}

console.log('— Cas 15 : webhook failed → pas de crédit —');
{
  const refId = `AFD${testUserId}${Date.now()}TEST15`;
  const info = await db.prepare(
    `INSERT INTO payment_orders (user_id, package_id, amount, currency, phone_number, status, kpay_payment_id)
     VALUES (?, ?, 1000, 'XAF', '+237690001234', 'processing', ?)`
  ).run(testUserId, testPkgId, refId);
  const orderId = Number(info.lastInsertRowid);

  const initialCredits = (await db.prepare('SELECT credits FROM users WHERE id = ?').get(testUserId) as { credits: number }).credits;

  const webhookPayload = JSON.stringify({
    tid: 'TID123456',
    refid: refId,
    statusid: '02',
    statusdesc: 'TARGET_AUTHORIZATION_ERROR',
    statusmsg: 'Not enough funds',
  });

  // C3 : signature HMAC obligatoire — on signe avec le secret de test.
  const signature = crypto.createHmac('sha256', TEST_WEBHOOK_SECRET).update(webhookPayload).digest('hex');
  const result = await handleKpayWebhook(webhookPayload, signature);

  check(result.handled === true, 'handled true');

  const order = await db.prepare('SELECT * FROM payment_orders WHERE id = ?').get(orderId) as { status: string };
  check(order.status === 'failed', `order status failed (got ${order.status})`);

  const finalCredits = (await db.prepare('SELECT credits FROM users WHERE id = ?').get(testUserId) as { credits: number }).credits;
  check(finalCredits === initialCredits, `credits inchangées (got ${finalCredits})`);

  // Cleanup
  await db.prepare('DELETE FROM payment_orders WHERE id = ?').run(orderId);
}

// ──────────────────────────────────────────────────────────────────
// Cas 16 : generateRefId unique
// ──────────────────────────────────────────────────────────────────

console.log('— Cas 16 : generateRefId est unique —');
{
  const ref1 = generateRefId(1);
  const ref2 = generateRefId(1);
  check(ref1 !== ref2, `ref1=${ref1} ≠ ref2=${ref2}`);
  check(ref1.startsWith('AFD1'), `ref1 commence par AFD1 (got ${ref1.slice(0, 4)})`);
}

// ──────────────────────────────────────────────────────────────────
// Cleanup
// ──────────────────────────────────────────────────────────────────

// Remove test data
await db.prepare("DELETE FROM payment_orders WHERE user_id = ?").run(testUserId);
await db.prepare("DELETE FROM transactions WHERE user_id = ? AND description LIKE '%Test Package%'").run(testUserId);
await db.prepare("DELETE FROM users WHERE email = 'test-payment@example.com'").run();
await db.prepare("DELETE FROM credit_packages WHERE name = 'Test Package'").run();

// Restaurer le secret webhook d'origine (ligne créée par ce run si absente avant).
if (prevWebhookSecret === null) {
  await db.prepare("DELETE FROM settings WHERE key = 'kpay_webhook_secret'").run();
} else {
  await db.prepare("UPDATE settings SET value = ? WHERE key = 'kpay_webhook_secret'").run(prevWebhookSecret);
}

// ──────────────────────────────────────────────────────────────────
// Results
// ──────────────────────────────────────────────────────────────────

console.log('');
if (failures > 0) {
  console.log(`❌ ${failures}/${count} contrôles ont échoué.`);
  process.exit(1);
}
console.log(`✅ ${count}/${count} contrôles de paiement OK.`);
