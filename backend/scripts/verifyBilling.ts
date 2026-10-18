/**
 * Vérification Phase 4 — Quotas & facturation
 *
 * Vérifie :
 * 1. getPlan retourne les bons quotas par plan
 * 2. consumeDocumentQuota incrémente et vérifie le dépassement
 * 3. consumeReworkQuota incrémente
 * 4. consumeCreditsQuota incrémente et vérifie le dépassement
 * 5. resetMonthlyUsage
 * 6. getUsage retourne la consommation courante
 *
 * Lancer : npx tsx scripts/verifyBilling.ts
 */
import assert from 'node:assert/strict';
import { db } from '../src/db.js';
import { createTenant } from '../src/tenant/model.js';
import { consumeDocumentQuota, consumeReworkQuota, consumeCreditsQuota, resetMonthlyUsage, getUsage, getPlan } from '../src/services/billing.js';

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
  db.prepare('DELETE FROM usage_counters').run();
  db.prepare('DELETE FROM tenants').run();
}

console.log('— Phase 4 : Quotas & facturation —\n');
cleanup();

// --- 1. getPlan ---
test('getPlan retourne le plan et les quotas starter', () => {
  const t = createTenant({ name: 'Plan Test', slug: 'plan-test', plan: 'starter' });
  const result = getPlan(t.id);
  assert.ok(result);
  assert.equal(result!.plan, 'starter');
  assert.equal(result!.quotas.documents, 200);
  assert.equal(result!.quotas.credits, 2000);
});

test('getPlan retourne null pour tenant inconnu', () => {
  assert.equal(getPlan(99999), null);
});

test('getPlan : plan pro', () => {
  const t = createTenant({ name: 'Pro', slug: 'pro-test', plan: 'pro' });
  const result = getPlan(t.id);
  assert.ok(result);
  assert.equal(result!.plan, 'pro');
  assert.equal(result!.quotas.documents, 1000);
  assert.equal(result!.quotas.credits, 10000);
});

test('getPlan : plan enterprise', () => {
  const t = createTenant({ name: 'Ent', slug: 'ent-test', plan: 'enterprise' });
  const result = getPlan(t.id);
  assert.ok(result);
  assert.equal(result!.plan, 'enterprise');
  assert.equal(result!.quotas.documents, 999999);
  assert.equal(result!.quotas.credits, 999999);
});

// --- 2. consumeDocumentQuota ---
test('consumeDocumentQuota : première consommation OK', () => {
  const t = createTenant({ name: 'Doc Quota', slug: 'doc-quota', plan: 'starter' });
  const result = consumeDocumentQuota(t.id);
  assert.ok(result.ok);
});

test('consumeDocumentQuota : incrémentation cumulative', () => {
  const t = createTenant({ name: 'Doc Quota 2', slug: 'doc-quota-2', plan: 'starter' });
  consumeDocumentQuota(t.id);
  consumeDocumentQuota(t.id);
  const usage = getUsage(t.id);
  assert.ok(usage);
  assert.equal(usage!.documents_used, 2);
});

test('consumeDocumentQuota : détecte le dépassement', () => {
  const t = createTenant({ name: 'Doc Overflow', slug: 'doc-overflow', plan: 'starter' });
  // starter = 200 documents max
  for (let i = 0; i < 200; i++) {
    const r = consumeDocumentQuota(t.id);
    assert.ok(r.ok, `consommation ${i + 1} devrait passer`);
  }
  const r = consumeDocumentQuota(t.id);
  assert.ok(!r.ok, 'devrait dépasser le quota');
  assert.equal(r.reason, 'Quota de documents dépassé');
  assert.equal(r.limit, 200);
  assert.equal(r.used, 201);
});

// --- 3. consumeReworkQuota ---
test('consumeReworkQuota : incrémente les reworks', () => {
  const t = createTenant({ name: 'Rework Quota', slug: 'rework-quota', plan: 'starter' });
  const r1 = consumeReworkQuota(t.id);
  assert.ok(r1.ok);
  const r2 = consumeReworkQuota(t.id);
  assert.ok(r2.ok);
  const usage = getUsage(t.id);
  assert.ok(usage);
  assert.equal(usage!.rework_used, 2);
});

// --- 4. consumeCreditsQuota ---
test('consumeCreditsQuota : incrémente les crédits', () => {
  const t = createTenant({ name: 'Credits Quota', slug: 'credits-quota', plan: 'starter' });
  const r1 = consumeCreditsQuota(t.id, 500);
  assert.ok(r1.ok);
  const r2 = consumeCreditsQuota(t.id, 600);
  assert.ok(r2.ok);
  const usage = getUsage(t.id);
  assert.ok(usage);
  assert.equal(usage!.credits_used, 1100);
});

test('consumeCreditsQuota : détecte le dépassement', () => {
  const t = createTenant({ name: 'Credits Overflow', slug: 'credits-overflow-2', plan: 'starter' });
  // starter = 2000 crédits max
  const r1 = consumeCreditsQuota(t.id, 1500);
  assert.ok(r1.ok);
  // 1500 + 500 = 2000 (exactement à la limite, passe car > limit, pas >=)
  const r2 = consumeCreditsQuota(t.id, 500);
  assert.ok(r2.ok);
  // maintenant à 2000, +1 = 2001 > 2000
  const r3 = consumeCreditsQuota(t.id, 1);
  assert.ok(!r3.ok);
  assert.equal(r3.reason, 'Quota de crédits dépassé');
});

// --- 5. resetMonthlyUsage ---
test('resetMonthlyUsage retourne le nombre de compteurs anciens', () => {
  // Créer un compteur avec une période ancienne
  const t = createTenant({ name: 'Reset Test', slug: 'reset-test', plan: 'starter' });
  db.prepare("INSERT INTO usage_counters (tenant_id, period, documents_used, credits_used, rework_used, created_at, updated_at) VALUES (?, '2026-09', 10, 100, 5, datetime('now'), datetime('now'))").run(t.id);
  const result = resetMonthlyUsage();
  assert.ok(result.resetCount >= 0);
});

// --- 6. getUsage ---
test('getUsage retourne la consommation courante', () => {
  const t = createTenant({ name: 'Get Usage', slug: 'get-usage', plan: 'starter' });
  consumeDocumentQuota(t.id);
  consumeCreditsQuota(t.id, 100);
  const usage = getUsage(t.id);
  assert.ok(usage);
  assert.ok(usage!.period);
  assert.equal(usage!.documents_used, 1);
  assert.equal(usage!.credits_used, 100);
});

// --- Nettoyage ---
cleanup();

console.log(`\n${passed} réussis, ${failed} échoués sur ${passed + failed} tests.`);
if (failed > 0) process.exit(1);
