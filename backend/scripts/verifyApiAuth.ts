/**
 * Vérification Phase 2 — Auth API par clé
 *
 * Vérifie :
 * 1. Génération de clé (préfixe, hash bcrypt)
 * 2. Vérification de clé valide
 * 3. Rejet de clé invalide
 * 4. Rejet de clé révoquée
 * 5. Rejet de clé avec mauvais préfixe
 * 6. Mise à jour last_used_at
 * 7. Rotation de clé (créer + révoquer)
 * 8. Génération de clés uniques
 *
 * Lancer : npx tsx scripts/verifyApiAuth.ts
 */
import assert from 'node:assert/strict';
import { db } from '../src/db.js';
import { createTenant } from '../src/tenant/model.js';
import { createApiKey, verifyApiKey, revokeApiKey, listApiKeys } from '../src/tenant/apiKey.js';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}: ${(err as Error).message}`);
  }
}

function cleanup() {
  db.prepare('DELETE FROM api_keys').run();
  db.prepare('DELETE FROM tenants').run();
}

console.log('— Phase 2 : Auth API par clé —\n');
cleanup();

// --- 1. Génération de clé ---
test('génère une clé avec préfixe ak_live_', () => {
  const t = createTenant({ name: 'Key Test', slug: 'key-test' });
  const { key } = createApiKey(t.id, 'Test Key');
  assert.ok(key.startsWith('ak_live_'));
  assert.ok(key.length > 40); // préfixe + 64 hex chars
});

// --- 2. Vérification clé valide ---
test('vérifie une clé valide et retourne ApiKey', () => {
  const t = createTenant({ name: 'Valid Key', slug: 'valid-key' });
  const { key } = createApiKey(t.id, 'Valid');
  const result = verifyApiKey(key);
  assert.ok(result);
  assert.equal(result!.tenant_id, t.id);
});

// --- 3. Rejet clé invalide ---
test('rejette une clé invalide', () => {
  const result = verifyApiKey('ak_live_invalidkey123456789012345678901234567890');
  assert.equal(result, null);
});

// --- 4. Rejet clé révoquée ---
test('rejette une clé révoquée', () => {
  const t = createTenant({ name: 'Revoked', slug: 'revoked-key' });
  const { key, apiKey } = createApiKey(t.id, 'Revoked');
  revokeApiKey(apiKey.id);
  const result = verifyApiKey(key);
  assert.equal(result, null);
});

// --- 5. Rejet mauvais préfixe ---
test('rejette une clé avec mauvais préfixe', () => {
  const result = verifyApiKey('sk_live_abc123');
  assert.equal(result, null);
});

// --- 6. Mise à jour last_used_at ---
test('met à jour last_used_at après vérification', () => {
  const t = createTenant({ name: 'Last Used', slug: 'last-used' });
  const { key, apiKey } = createApiKey(t.id, 'Last Used');
  assert.equal(apiKey.last_used_at, null);
  verifyApiKey(key);
  const updated = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(apiKey.id) as { last_used_at: string | null };
  assert.ok(updated.last_used_at !== null);
});

// --- 7. Rotation de clé ---
test('rotation : créer une nouvelle clé et révoquer l\'ancienne', () => {
  const t = createTenant({ name: 'Rotation', slug: 'rotation-key' });
  const first = createApiKey(t.id, 'First');
  const second = createApiKey(t.id, 'Second');
  revokeApiKey(first.apiKey.id);

  assert.equal(verifyApiKey(first.key), null);
  assert.ok(verifyApiKey(second.key));

  const keys = listApiKeys(t.id);
  assert.equal(keys.length, 2);
});

// --- 8. Clés uniques ---
test('génère des clés uniques', () => {
  const t = createTenant({ name: 'Unique', slug: 'unique-key' });
  const keys = new Set<string>();
  for (let i = 0; i < 10; i++) {
    const { key } = createApiKey(t.id, `Key ${i}`);
    keys.add(key);
  }
  assert.equal(keys.size, 10);
});

// --- 9. listApiKeys ne renvoie pas le hash ---
test('listApiKeys ne renvoie pas key_hash', () => {
  const t = createTenant({ name: 'List Keys', slug: 'list-keys' });
  createApiKey(t.id, 'Visible');
  const keys = listApiKeys(t.id);
  assert.equal(keys.length, 1);
  assert.ok(!('key_hash' in keys[0]));
});

// --- Nettoyage ---
cleanup();

console.log(`\n${passed} réussis, ${failed} échoués sur ${passed + failed} tests.`);
if (failed > 0) process.exit(1);
