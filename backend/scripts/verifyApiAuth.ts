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
import { db } from './lib/testDb.js';
import { createTenant } from '../src/tenant/model.js';
import { createApiKey, verifyApiKey, revokeApiKey, listApiKeys } from '../src/tenant/apiKey.js';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => unknown): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}: ${(err as Error).message}`);
  }
}

async function cleanup() {
  await db.prepare('DELETE FROM api_keys').run();
  await db.prepare('DELETE FROM tenants').run();
}

console.log('— Phase 2 : Auth API par clé —\n');
await cleanup();

// --- 1. Génération de clé ---
await test('génère une clé avec préfixe ak_live_', async () => {
  const t = await createTenant({ name: 'Key Test', slug: 'key-test' });
  const { key } = await createApiKey(t.id, 'Test Key');
  assert.ok(key.startsWith('ak_live_'));
  assert.ok(key.length > 40); // préfixe + 64 hex chars
});

// --- 2. Vérification clé valide ---
await test('vérifie une clé valide et retourne ApiKey', async () => {
  const t = await createTenant({ name: 'Valid Key', slug: 'valid-key' });
  const { key } = await createApiKey(t.id, 'Valid');
  const result = await verifyApiKey(key);
  assert.ok(result);
  assert.equal(result!.tenant_id, t.id);
});

// --- 3. Rejet clé invalide ---
await test('rejette une clé invalide', async () => {
  const result = await verifyApiKey('ak_live_invalidkey123456789012345678901234567890');
  assert.equal(result, null);
});

// --- 4. Rejet clé révoquée ---
await test('rejette une clé révoquée', async () => {
  const t = await createTenant({ name: 'Revoked', slug: 'revoked-key' });
  const { key, apiKey } = await createApiKey(t.id, 'Revoked');
  await revokeApiKey(apiKey.id);
  const result = await verifyApiKey(key);
  assert.equal(result, null);
});

// --- 5. Rejet mauvais préfixe ---
await test('rejette une clé avec mauvais préfixe', async () => {
  const result = await verifyApiKey('sk_live_abc123');
  assert.equal(result, null);
});

// --- 6. Mise à jour last_used_at ---
await test('met à jour last_used_at après vérification', async () => {
  const t = await createTenant({ name: 'Last Used', slug: 'last-used' });
  const { key, apiKey } = await createApiKey(t.id, 'Last Used');
  assert.equal(apiKey.last_used_at, null);
  await verifyApiKey(key);
  const updated = await db.prepare('SELECT * FROM api_keys WHERE id = ?').get(apiKey.id) as { last_used_at: string | null };
  assert.ok(updated.last_used_at !== null);
});

// --- 7. Rotation de clé ---
await test('rotation : créer une nouvelle clé et révoquer l\'ancienne', async () => {
  const t = await createTenant({ name: 'Rotation', slug: 'rotation-key' });
  const first = await createApiKey(t.id, 'First');
  const second = await createApiKey(t.id, 'Second');
  await revokeApiKey(first.apiKey.id);

  assert.equal(await verifyApiKey(first.key), null);
  assert.ok(await verifyApiKey(second.key));

  const keys = await listApiKeys(t.id);
  assert.equal(keys.length, 2);
});

// --- 8. Clés uniques ---
await test('génère des clés uniques', async () => {
  const t = await createTenant({ name: 'Unique', slug: 'unique-key' });
  const keys = new Set<string>();
  for (let i = 0; i < 10; i++) {
    const { key } = await createApiKey(t.id, `Key ${i}`);
    keys.add(key);
  }
  assert.equal(keys.size, 10);
});

// --- 9. listApiKeys ne renvoie pas le hash ---
await test('listApiKeys ne renvoie pas key_hash', async () => {
  const t = await createTenant({ name: 'List Keys', slug: 'list-keys' });
  await createApiKey(t.id, 'Visible');
  const keys = await listApiKeys(t.id);
  assert.equal(keys.length, 1);
  assert.ok(!('key_hash' in keys[0]));
});

// --- Nettoyage ---
await cleanup();

console.log(`\n${passed} réussis, ${failed} échoués sur ${passed + failed} tests.`);
if (failed > 0) process.exit(1);
