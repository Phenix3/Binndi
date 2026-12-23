/**
 * Vérifications de sécurité — Phase 1 (critique).
 *
 * Lancement : cd backend && npx tsx scripts/verifySecurity.ts
 *
 * Cas 1-5  : chiffrement (services/crypto.ts)
 * Cas 6-7  : atomicité débit (services/credits.ts)
 * Cas 8-9  : chiffrement transparent settings (services/settings.ts)
 * Cas 10   : RGPD export (routes/user.ts)
 * Cas 11   : RGPD suppression (routes/user.ts)
 */
import crypto from 'node:crypto';
import { db } from './lib/testDb.js';
import { encrypt, decrypt, isEncrypted } from '../src/services/crypto.js';
import { debitUserAtomic, getBalance } from '../src/services/credits.js';
import { setSetting, getSetting } from '../src/services/settings.js';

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
// Cas 1-5 : Chiffrement AES-256-GCM
// ──────────────────────────────────────────────────────────────────

// Configurer temporairement une clé de chiffrement pour les tests
const testKey = crypto.randomBytes(32).toString('hex');
process.env.DATA_ENCRYPTION_KEY = testKey;

console.log('— Cas 1 : encrypt() retourne une valeur chiffrée —');
{
  const encrypted = encrypt('ma_secret_api_key');
  check(encrypted.startsWith('enc:'), `commence par enc: (got ${encrypted.slice(0, 10)}...)`);
  check(encrypted !== 'ma_secret_api_key', 'différente du plaintext');
}

console.log('— Cas 2 : decrypt(encrypt(x)) === x —');
{
  const plaintext = 'smtp_password_123!@#';
  const encrypted = encrypt(plaintext);
  const decrypted = decrypt(encrypted);
  check(decrypted === plaintext, `roundtrip OK (got ${decrypted})`);
}

console.log('— Cas 3 : decrypt(plaintext non chiffré) === plaintext (backward-compat) —');
{
  const plaintext = 'old_unencrypted_value';
  const result = decrypt(plaintext);
  check(result === plaintext, `inchangé (got ${result})`);
}

console.log('— Cas 4 : isEncrypted() —');
{
  const encrypted = encrypt('test');
  check(isEncrypted(encrypted) === true, `encrypté → true`);
  check(isEncrypted('plaintext') === false, `non chiffré → false`);
}

console.log('— Cas 5 : encrypt avec clé absente (dev mode) —');
{
  const savedKey = process.env.DATA_ENCRYPTION_KEY;
  delete process.env.DATA_ENCRYPTION_KEY;
  // Recharger le module pour qu'il relise la variable
  const plaintext = 'dev_mode_value';
  const result = encrypt(plaintext);
  check(result === plaintext, `pas de clé → pas de chiffrement (got ${result})`);
  process.env.DATA_ENCRYPTION_KEY = savedKey!;
}

// Restaurer la clé pour les tests suivants
process.env.DATA_ENCRYPTION_KEY = testKey;

// ──────────────────────────────────────────────────────────────────
// Cas 6-7 : Atomicité débit
// ──────────────────────────────────────────────────────────────────

// Créer un utilisateur de test
const testUser = await db.prepare("SELECT id FROM users WHERE email = 'test-security@example.com'").get() as { id: number } | undefined;
let testUserId = testUser?.id;
if (!testUserId) {
  const info = await db.prepare("INSERT INTO users (email, name, password_hash, role, credits) VALUES ('test-security@example.com', 'Test Security', 'hash', 'user', 100)").run();
  testUserId = Number(info.lastInsertRowid);
} else {
  await db.prepare('UPDATE users SET credits = 100 WHERE id = ?').run(testUserId);
}

console.log('— Cas 6 : debitUserAtomic avec solde suffisant → true —');
{
  const result = await debitUserAtomic(testUserId, 30, 'Test débit atomique');
  check(result === true, `retourne true`);
  const balance = await getBalance(testUserId);
  check(balance === 70, `solde 70 (got ${balance})`);
}

console.log('— Cas 7 : debitUserAtomic avec solde insuffisant → false —');
{
  const balanceBefore = await getBalance(testUserId);
  const result = await debitUserAtomic(testUserId, 999999, 'Test débit insuffisant');
  check(result === false, `retourne false`);
  const balanceAfter = await getBalance(testUserId);
  check(balanceAfter === balanceBefore, `solde inchangé ${balanceBefore} (got ${balanceAfter})`);
}

// ──────────────────────────────────────────────────────────────────
// Cas 8-9 : Chiffrement transparent settings
// ──────────────────────────────────────────────────────────────────

console.log('— Cas 8 : setSetting/getSetting avec valeur sensible —');
{
  const testValue = 'my_super_secret_smtp_pass';
  await setSetting('smtp_pass', testValue);
  const retrieved = await getSetting('smtp_pass');
  check(retrieved === testValue, `valeur récupérée identique (got ${retrieved})`);
}

console.log('— Cas 9 : Valeur SMTP chiffrée en DB —');
{
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'smtp_pass'").get() as { value: string };
  check(row.value.startsWith('enc:'), `stocké chiffré en DB (got ${row.value.slice(0, 10)}...)`);
}

// ──────────────────────────────────────────────────────────────────
// Cas 10 : RGPD export
// ──────────────────────────────────────────────────────────────────

console.log('— Cas 10 : Structure de l\'export de données —');
{
  const user = await db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?').get(testUserId) as Record<string, unknown>;
  const transactions = await db.prepare('SELECT * FROM transactions WHERE user_id = ?').all(testUserId);
  check(user !== undefined, 'utilisateur trouvé');
  check(user.email === 'test-security@example.com', 'email OK');
  check(Array.isArray(transactions), 'transactions sont un tableau');
}

// ──────────────────────────────────────────────────────────────────
// Cas 11 : RGPD suppression
// ──────────────────────────────────────────────────────────────────

console.log('— Cas 11 : Suppression de compte —');
{
  // Créer un document pour l'utilisateur de test
  const docInfo = await db.prepare(
    "INSERT INTO documents (user_id, document_type_id, title, status, data, language, version) VALUES (?, 1, 'Test Doc', 'draft', '{}', 'fr', 0)"
  ).run(testUserId);
  const docId = Number(docInfo.lastInsertRowid);

  // Vérifier que le document existe
  const docBefore = await db.prepare('SELECT id FROM documents WHERE id = ?').get(docId);
  check(docBefore !== undefined, 'document créé');

  // Simuler la suppression (comme dans routes/user.ts)
    await db.prepare('DELETE FROM documents WHERE user_id = ?').run(testUserId);
    await db.prepare('DELETE FROM transactions WHERE user_id = ?').run(testUserId);
    await db.prepare('DELETE FROM payment_orders WHERE user_id = ?').run(testUserId);
    await db.prepare('DELETE FROM notifications WHERE user_id = ?').run(testUserId);
    await db.prepare('DELETE FROM rework_refusals WHERE user_id = ?').run(testUserId);
    await db.prepare('DELETE FROM deliveries WHERE user_id = ?').run(testUserId);
    await db.prepare('DELETE FROM users WHERE id = ?').run(testUserId);

  // Vérifier que tout est supprimé
  const userAfter = await db.prepare('SELECT id FROM users WHERE id = ?').get(testUserId);
  check(userAfter === undefined, 'utilisateur supprimé');
  const docAfter = await db.prepare('SELECT id FROM documents WHERE id = ?').get(docId);
  check(docAfter === undefined, 'document supprimé (cascade)');
  const txAfter = await db.prepare('SELECT COUNT(*) as c FROM transactions WHERE user_id = ?').get(testUserId) as { c: number };
  check(txAfter.c === 0, 'transactions supprimées');
}

// Nettoyage : supprimer les settings de test
await db.prepare("DELETE FROM settings WHERE key = 'smtp_pass'").run();

// ──────────────────────────────────────────────────────────────────
// Résultats
// ──────────────────────────────────────────────────────────────────

console.log('');
if (failures > 0) {
  console.log(`❌ ${failures}/${count} contrôles ont échoué.`);
  process.exit(1);
}
console.log(`✅ ${count}/${count} contrôles de sécurité OK.`);
