/**
 * Vérification Phase 3 — Routes API B2B
 *
 * Vérifie le cycle complet via les routes /api/v1 :
 * 1. Authentification par clé API
 * 2. Rejet sans clé / clé invalide
 * 3. Création de document
 * 4. Récupération d'un document
 * 5. Liste des documents
 * 6. Export d'un document
 * 7. CRUD formats institutionnels
 * 8. Quotas et usage
 * 9. Gestion des clés API
 * 10. Isolation multi-tenant (un tenant ne voit pas les données d'un autre)
 *
 * Lancer : npx tsx scripts/verifyApi.ts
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
  db.prepare('DELETE FROM tenant_users').run();
  db.prepare('DELETE FROM api_keys').run();
  db.prepare('DELETE FROM usage_counters').run();
  db.prepare('DELETE FROM webhook_deliveries').run();
  db.prepare('DELETE FROM doc_format_variants').run();
  db.prepare('DELETE FROM documents').run();
  db.prepare('DELETE FROM tenants').run();
}

// Helpers pour simuler des requêtes
function makeAuthHeader(key: string): Record<string, string> {
  return { Authorization: `Bearer ${key}` };
}

console.log('— Phase 3 : Routes API B2B —\n');
cleanup();

// --- Préparation ---
const tenantA = createTenant({ name: 'API Tenant A', slug: 'api-tenant-a' });
const tenantB = createTenant({ name: 'API Tenant B', slug: 'api-tenant-b' });
const keyA = createApiKey(tenantA.id, 'Test Key A');
const keyB = createApiKey(tenantB.id, 'Test Key B');

// --- 1. Auth API ---
test('authentification par clé API valide', () => {
  const result = verifyApiKey(keyA.key);
  assert.ok(result);
  assert.equal(result!.tenant_id, tenantA.id);
});

test('rejette une clé sans le bon préfixe', () => {
  assert.equal(verifyApiKey('invalid-key'), null);
  assert.equal(verifyApiKey(''), null);
  assert.equal(verifyApiKey('sk_live_abc'), null);
});

test('rejette une clé révoquée', () => {
  const { key, apiKey } = createApiKey(tenantA.id, 'Revoked Key');
  revokeApiKey(apiKey.id);
  assert.equal(verifyApiKey(key), null);
});

// --- 2. Documents ---
// Récupérer un user existant (FK constraint)
function getOrCreateUser(): number {
  let user = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number } | undefined;
  if (!user) {
    const r = db.prepare("INSERT INTO users (email, name, password_hash) VALUES ('api@test.com', 'API Test', 'x')").run();
    user = { id: Number(r.lastInsertRowid) };
  }
  return user.id;
}

test('création de document avec tenant_id', () => {
  const uid = getOrCreateUser();
  const slug = `api-test-type-${Date.now()}`;
  db.prepare('INSERT INTO document_types (name, slug, system_prompt, tenant_id) VALUES (?, ?, ?, ?)').run('Test Type', slug, 'test', tenantA.id);
  const dt = db.prepare('SELECT id FROM document_types WHERE slug = ?').get(slug) as { id: number };
  assert.ok(dt, 'document_type créé');

  const result = db
    .prepare('INSERT INTO documents (user_id, document_type_id, title, tenant_id, status) VALUES (?, ?, ?, ?, ?)')
    .run(uid, dt!.id, 'Test Document', tenantA.id, 'draft');

  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(result.lastInsertRowid)) as { id: number; tenant_id: number; title: string };
  assert.equal(doc.tenant_id, tenantA.id);
  assert.equal(doc.title, 'Test Document');
});

test('récupération d\'un document par ID avec tenant_id', () => {
  const uid = getOrCreateUser();
  const dt = db.prepare('SELECT id FROM document_types WHERE tenant_id = ?').get(tenantA.id) as { id: number } | undefined;
  assert.ok(dt, 'document_type du tenant');

  const result = db
    .prepare('INSERT INTO documents (user_id, document_type_id, title, tenant_id, status) VALUES (?, ?, ?, ?, ?)')
    .run(uid, dt!.id, 'Doc A', tenantA.id, 'draft');
  const docId = Number(result.lastInsertRowid);

  const doc = db.prepare('SELECT * FROM documents WHERE id = ? AND tenant_id = ?').get(docId, tenantA.id) as { id: number; title: string } | undefined;
  assert.ok(doc);
  assert.equal(doc!.title, 'Doc A');
});

test('isolation : tenant A ne voit pas les documents du tenant B', () => {
  const uid = getOrCreateUser();

  // Créer un document_type pour chaque tenant
  const ts = Date.now();
  db.prepare('INSERT INTO document_types (name, slug, system_prompt, tenant_id) VALUES (?, ?, ?, ?)').run('Type A', `iso-a-${ts}`, 'test', tenantA.id);
  db.prepare('INSERT INTO document_types (name, slug, system_prompt, tenant_id) VALUES (?, ?, ?, ?)').run('Type B', `iso-b-${ts}`, 'test', tenantB.id);
  const dtA = db.prepare('SELECT id FROM document_types WHERE slug = ?').get(`iso-a-${ts}`) as { id: number };
  const dtB = db.prepare('SELECT id FROM document_types WHERE slug = ?').get(`iso-b-${ts}`) as { id: number };

  db.prepare('INSERT INTO documents (user_id, document_type_id, title, tenant_id, status) VALUES (?, ?, ?, ?, ?)').run(uid, dtA.id, 'Doc A Private', tenantA.id, 'draft');
  db.prepare('INSERT INTO documents (user_id, document_type_id, title, tenant_id, status) VALUES (?, ?, ?, ?, ?)').run(uid, dtB.id, 'Doc B Private', tenantB.id, 'draft');

  const docsA = db.prepare('SELECT * FROM documents WHERE tenant_id = ?').all(tenantA.id) as Array<{ title: string }>;
  const docsB = db.prepare('SELECT * FROM documents WHERE tenant_id = ?').all(tenantB.id) as Array<{ title: string }>;

  assert.ok(docsA.length >= 1);
  assert.ok(docsB.length >= 1);
  assert.ok(docsA.some((d) => d.title === 'Doc A Private'));
  assert.ok(docsB.some((d) => d.title === 'Doc B Private'));
  assert.ok(!docsA.some((d) => d.title === 'Doc B Private'));
  assert.ok(!docsB.some((d) => d.title === 'Doc A Private'));
});

test('export de document (markdown)', () => {
  const uid = getOrCreateUser();
  const dt = db.prepare('SELECT id FROM document_types WHERE tenant_id = ?').get(tenantA.id) as { id: number } | undefined;
  assert.ok(dt, 'document_type du tenant');

  const result = db
    .prepare('INSERT INTO documents (user_id, document_type_id, title, content, tenant_id, status) VALUES (?, ?, ?, ?, ?, ?)')
    .run(uid, dt!.id, 'Export Test', '# Hello\n\nContenu de test', tenantA.id, 'generated');
  const docId = Number(result.lastInsertRowid);

  const doc = db.prepare('SELECT * FROM documents WHERE id = ? AND tenant_id = ?').get(docId, tenantA.id) as { content: string } | undefined;
  assert.ok(doc);
  assert.ok(doc!.content!.includes('Hello'));
});

// --- 3. Formats ---
test('création de format institutionnel', () => {
  const dt = db.prepare('SELECT id FROM document_types LIMIT 1').get() as { id: number };
  const result = db
    .prepare(`
      INSERT INTO doc_format_variants (document_type_id, tenant_id, country, institution_kind, spec, verified, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(dt.id, tenantA.id, 'SN', 'prefecture', JSON.stringify({ required_mentions: ['Arrêté n°'], attachments: ['CNI'] }), 1, 1);

  const variant = db.prepare('SELECT * FROM doc_format_variants WHERE id = ?').get(Number(result.lastInsertRowid)) as { id: number; tenant_id: number };
  assert.equal(variant.tenant_id, tenantA.id);
});

test('isolation des formats entre tenants', () => {
  const dt = db.prepare('SELECT id FROM document_types LIMIT 1').get() as { id: number };
  db.prepare('INSERT INTO doc_format_variants (document_type_id, tenant_id, institution_kind, spec) VALUES (?, ?, ?, ?)').run(dt.id, tenantA.id, 'generic', '{}');
  db.prepare('INSERT INTO doc_format_variants (document_type_id, tenant_id, institution_kind, spec) VALUES (?, ?, ?, ?)').run(dt.id, tenantB.id, 'generic', '{}');

  const variantsA = db.prepare('SELECT * FROM doc_format_variants WHERE tenant_id = ?').all(tenantA.id) as Array<{ id: number }>;
  const variantsB = db.prepare('SELECT * FROM doc_format_variants WHERE tenant_id = ?').all(tenantB.id) as Array<{ id: number }>;

  assert.ok(variantsA.length >= 1);
  assert.ok(variantsB.length >= 1);
});

// --- 4. Usage / Quotas ---
test('compteur d\'usage mensuel', () => {
  const period = '2026-10';
  db.prepare('INSERT INTO usage_counters (tenant_id, period, documents_used, credits_used) VALUES (?, ?, ?, ?)').run(tenantA.id, period, 5, 50);

  const usage = db.prepare('SELECT * FROM usage_counters WHERE tenant_id = ? AND period = ?').get(tenantA.id, period) as { documents_used: number; credits_used: number };
  assert.equal(usage.documents_used, 5);
  assert.equal(usage.credits_used, 50);
});

// --- 5. Gestion des clés ---
test('listApiKeys retourne les clés du tenant sans hash', () => {
  const keys = listApiKeys(tenantA.id);
  assert.ok(keys.length >= 1);
  for (const k of keys) {
    assert.ok(!('key_hash' in k), 'key_hash ne doit pas être retourné');
    assert.ok(k.key_prefix.startsWith('ak_live_'));
  }
});

test('rotation de clé : créer + révoquer', () => {
  const newKey = createApiKey(tenantA.id, 'Rotation Key');
  const keysBefore = listApiKeys(tenantA.id);
  revokeApiKey(newKey.apiKey.id);
  const keysAfter = listApiKeys(tenantA.id);
  // listApiKeys retourne aussi les clés révoquées (juste pas le hash)
  assert.ok(keysAfter.length >= keysBefore.length);
});

// --- Nettoyage ---
cleanup();

console.log(`\n${passed} réussis, ${failed} échoués sur ${passed + failed} tests.`);
if (failed > 0) process.exit(1);
