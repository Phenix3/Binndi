/**
 * Vérification Phase 1 — Multi-tenant
 *
 * Vérifie :
 * 1. Création de tenant (name, slug validation, quotas par plan)
 * 2. Unicité du slug
 * 3. Rattachement utilisateur-tenant + rôles
 * 4. Isolation : un tenant ne peut pas voir les données d'un autre
 * 5. Compteurs d'usage mensuel
 * 6. Migration tenant_id sur les tables existantes
 *
 * Lancer : npx tsx scripts/verifyTenant.ts
 */
import assert from 'node:assert/strict';
import { db } from '../src/db.js';
import { createTenant, getTenantById, getTenantBySlug, listTenants, isActiveTenant } from '../src/tenant/model.js';
import { addTenantUser, getTenantRole, getTenantsForUser, removeTenantUser } from '../src/tenant/userModel.js';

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
  db.prepare('DELETE FROM tenants').run();
}

console.log('— Phase 1 : Multi-tenant —\n');
cleanup();

// --- 1. Création de tenant ---
test('createTenant crée un tenant avec valeurs par défaut trial', () => {
  const t = createTenant({ name: 'Acme School', slug: 'acme-school' });
  assert.ok(t.id > 0);
  assert.equal(t.name, 'Acme School');
  assert.equal(t.slug, 'acme-school');
  assert.equal(t.plan, 'trial');
  assert.equal(t.status, 'trial');
  assert.equal(t.quota_documents_month, 200);
  assert.equal(t.quota_credits_month, 2000);
});

test('createTenant avec plan pro applique les quotas pro', () => {
  const t = createTenant({ name: 'Pro Org', slug: 'pro-org', plan: 'pro' });
  assert.equal(t.plan, 'pro');
  assert.equal(t.quota_documents_month, 1000);
  assert.equal(t.quota_credits_month, 10000);
});

test('createTenant lève sur name vide', () => {
  assert.throws(() => createTenant({ name: '', slug: 'x-y' }), /name est requis/);
});

test('createTenant lève sur slug trop court', () => {
  assert.throws(() => createTenant({ name: 'X', slug: 'a' }), /au moins 2/);
});

test('createTenant lève sur slug avec caractères invalides', () => {
  assert.throws(() => createTenant({ name: 'X', slug: 'hello world' }), /lettres minuscules/);
  assert.throws(() => createTenant({ name: 'X', slug: '-tiret' }), /lettres minuscules/);
  assert.throws(() => createTenant({ name: 'X', slug: 'UPPER' }), /lettres minuscules/);
});

test('createTenant lève sur slug dupliqué', () => {
  createTenant({ name: 'First', slug: 'dup-test' });
  assert.throws(() => createTenant({ name: 'Second', slug: 'dup-test' }), /déjà utilisé/);
});

// --- 2. Requêtes ---
test('getTenantById retourne le tenant', () => {
  const t = createTenant({ name: 'Find Me', slug: 'find-me' });
  const found = getTenantById(t.id);
  assert.ok(found);
  assert.equal(found!.slug, 'find-me');
});

test('getTenantById retourne null pour id inconnu', () => {
  const found = getTenantById(99999);
  assert.equal(found, null);
});

test('getTenantBySlug retourne le tenant', () => {
  const t = createTenant({ name: 'Slug Test', slug: 'slug-test' });
  const found = getTenantBySlug('slug-test');
  assert.ok(found);
  assert.equal(found!.id, t.id);
});

test('listTenants retourne tous les tenants', () => {
  // Créer 3 tenants pour ce test
  createTenant({ name: 'List 1', slug: 'list-1' });
  createTenant({ name: 'List 2', slug: 'list-2' });
  createTenant({ name: 'List 3', slug: 'list-3' });
  const all = listTenants();
  assert.ok(all.length >= 3);
  const slugs = all.map((t) => t.slug);
  assert.ok(slugs.includes('list-1'));
  assert.ok(slugs.includes('list-2'));
  assert.ok(slugs.includes('list-3'));
});

// --- 3. Rôles tenant-user ---
test('addTenantUser rattache un user avec rôle admin', () => {
  const t = createTenant({ name: 'Roles', slug: 'roles-test' });
  // Utiliser un user existant (admin) ou en créer un
  let user = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number } | undefined;
  if (!user) {
    const r = db.prepare("INSERT INTO users (email, name, password_hash) VALUES ('tenant@test.com', 'Test', 'x')").run();
    user = { id: Number(r.lastInsertRowid) };
  }
  addTenantUser(t.id, user.id, 'admin');
  const role = getTenantRole(t.id, user.id);
  assert.equal(role, 'admin');
});

test('getTenantRole retourne null si non rattaché', () => {
  const t = createTenant({ name: 'No Role', slug: 'no-role' });
  const uid = 999999;
  assert.equal(getTenantRole(t.id, uid), null);
});

test('removeTenantUser supprime le rattachement', () => {
  const t = createTenant({ name: 'Remove', slug: 'remove-test' });
  let user = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number } | undefined;
  if (!user) {
    const r = db.prepare("INSERT INTO users (email, name, password_hash) VALUES ('remove@test.com', 'Test', 'x')").run();
    user = { id: Number(r.lastInsertRowid) };
  }
  addTenantUser(t.id, user.id);
  removeTenantUser(t.id, user.id);
  assert.equal(getTenantRole(t.id, user.id), null);
});

test('un user peut appartenir à plusieurs tenants', () => {
  const t1 = createTenant({ name: 'Multi 1', slug: 'multi-1' });
  const t2 = createTenant({ name: 'Multi 2', slug: 'multi-2' });
  let user = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number } | undefined;
  if (!user) {
    const r = db.prepare("INSERT INTO users (email, name, password_hash) VALUES ('multi@test.com', 'Test', 'x')").run();
    user = { id: Number(r.lastInsertRowid) };
  }
  addTenantUser(t1.id, user.id, 'admin');
  addTenantUser(t2.id, user.id, 'member');
  const tenants = getTenantsForUser(user.id);
  assert.ok(tenants.length >= 2);
  const ids = tenants.map((x) => x.tenant_id);
  assert.ok(ids.includes(t1.id));
  assert.ok(ids.includes(t2.id));
});

// --- 4. Isolation ---
test('isolation : tenant A ne voit pas les documents du tenant B', () => {
  const tA = createTenant({ name: 'Iso A', slug: 'iso-a3' });
  const tB = createTenant({ name: 'Iso B', slug: 'iso-b3' });
  let uA = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number } | undefined;
  if (!uA) {
    const r = db.prepare("INSERT INTO users (email, name, password_hash) VALUES ('iso-a3@test.com', 'Test', 'x')").run();
    uA = { id: Number(r.lastInsertRowid) };
  }
  let uB = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number } | undefined;
  if (!uB) {
    const r = db.prepare("INSERT INTO users (email, name, password_hash) VALUES ('iso-b3@test.com', 'Test', 'x')").run();
    uB = { id: Number(r.lastInsertRowid) };
  }

  // Récupérer un document_type_id valide (NOT NULL constraint)
  let dt = db.prepare('SELECT id FROM document_types LIMIT 1').get() as { id: number } | undefined;
  if (!dt) {
    const r = db.prepare("INSERT INTO document_types (name, slug, role, system_prompt) VALUES ('Test', 'test-iso', 'writer', 'test')").run();
    dt = { id: Number(r.lastInsertRowid) };
  }

  db.prepare('INSERT INTO documents (user_id, document_type_id, title, tenant_id) VALUES (?, ?, ?, ?)').run(uA.id, dt.id, 'Doc A', tA.id);
  db.prepare('INSERT INTO documents (user_id, document_type_id, title, tenant_id) VALUES (?, ?, ?, ?)').run(uB.id, dt.id, 'Doc B', tB.id);

  const docsA = db.prepare('SELECT * FROM documents WHERE tenant_id = ?').all(tA.id) as Array<{ title: string }>;
  const docsB = db.prepare('SELECT * FROM documents WHERE tenant_id = ?').all(tB.id) as Array<{ title: string }>;

  assert.ok(docsA.length >= 1);
  assert.ok(docsB.length >= 1);
  assert.ok(docsA.some((d) => d.title === 'Doc A'));
  assert.ok(docsB.some((d) => d.title === 'Doc B'));
  assert.ok(!docsA.some((d) => d.title === 'Doc B'));
  assert.ok(!docsB.some((d) => d.title === 'Doc A'));
});

// --- 5. Compteurs d'usage ---
test('usage_counters : incrémentation et reset mensuel', () => {
  const t = createTenant({ name: 'Usage', slug: 'usage-test-2' });
  const period = '2026-10';

  db.prepare(`
    INSERT INTO usage_counters (tenant_id, period, documents_used, credits_used)
    VALUES (?, ?, 0, 0)
    ON CONFLICT(tenant_id, period) DO NOTHING
  `).run(t.id, period);

  db.prepare("UPDATE usage_counters SET documents_used = documents_used + 1, credits_used = credits_used + 5, updated_at = datetime('now') WHERE tenant_id = ? AND period = ?").run(t.id, period);

  const counter = db.prepare('SELECT * FROM usage_counters WHERE tenant_id = ? AND period = ?').get(t.id, period) as { documents_used: number; credits_used: number } | undefined;
  assert.ok(counter, 'usage_counters row should exist');
  assert.equal(counter!.documents_used, 1);
  assert.equal(counter!.credits_used, 5);

  // Créer d'abord le compteur pour la période précédente
  db.prepare(`
    INSERT INTO usage_counters (tenant_id, period, documents_used, credits_used)
    VALUES (?, ?, 10, 100)
    ON CONFLICT(tenant_id, period) DO NOTHING
  `).run(t.id, '2026-09');
  db.prepare("UPDATE usage_counters SET documents_used = 0, rework_used = 0, credits_used = 0, updated_at = datetime('now') WHERE tenant_id = ? AND period = ?").run(t.id, '2026-09');
  const old = db.prepare('SELECT * FROM usage_counters WHERE tenant_id = ? AND period = ?').get(t.id, '2026-09') as { documents_used: number } | undefined;
  assert.ok(old, 'old usage_counters row should exist');
  assert.equal(old!.documents_used, 0);
});

// --- 6. Quotas par plan ---
test('PLAN_QUOTAS a des valeurs cohérentes pour chaque plan', () => {
  const plans = ['trial', 'starter', 'pro', 'enterprise'] as const;
  for (const plan of plans) {
    const t = createTenant({ name: `Plan ${plan}`, slug: `plan-${plan}`, plan });
    assert.ok(t.quota_documents_month > 0, `plan ${plan} documents > 0`);
    assert.ok(t.quota_credits_month > 0, `plan ${plan} credits > 0`);
  }
});

// --- 7. isActiveTenant ---
test('isActiveTenant : trial et active = true, suspended = false', () => {
  const t = createTenant({ name: 'Active Test', slug: 'active-test' });
  assert.equal(isActiveTenant({ ...t, status: 'trial' }), true);
  assert.equal(isActiveTenant({ ...t, status: 'active' }), true);
  assert.equal(isActiveTenant({ ...t, status: 'suspended' }), false);
});

// --- 8. Validation slug edge cases ---
test('slug avec chiffres et tirets valide', () => {
  const t = createTenant({ name: 'Slug Valide', slug: 'ecole-2026-paris' });
  assert.equal(t.slug, 'ecole-2026-paris');
});

test('slug accepte uniquement minuscules (validation stricte)', () => {
  assert.throws(() => createTenant({ name: 'Case', slug: 'Mixed-Case' }), /lettres minuscules/);
  // Slug déjà en minuscules passe
  const t = createTenant({ name: 'Case', slug: 'already-lower' });
  assert.equal(t.slug, 'already-lower');
});

// --- 9. Migration tenant_id ---
test('tenant_id existe sur les tables métier', () => {
  const tables = ['users', 'documents', 'document_types', 'providers', 'agents', 'credit_packages', 'transactions', 'settings', 'currencies', 'rework_refusals', 'notifications', 'doc_format_variants', 'deliveries', 'variant_suggestions', 'payment_orders', 'audit_logs', 'document_versions'];
  for (const table of tables) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    assert.ok(cols.some((c) => c.name === 'tenant_id'), `tenant_id manquant sur ${table}`);
  }
});

// --- Nettoyage ---
cleanup();

// --- Résultat ---
console.log(`\n${passed} réussis, ${failed} échoués sur ${passed + failed} tests.`);
if (failed > 0) process.exit(1);
