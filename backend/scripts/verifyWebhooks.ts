/**
 * Vérification Phase 5 — Webhooks sortants
 *
 * Vérifie :
 * 1. Signature HMAC-SHA256 déterministe
 * 2. dispatchWebhook crée une entrée en attente
 * 3. getPendingWebhookDeliveries retourne les livraisons
 * 4. replayWebhookDelivery rejoue une livraison échouée
 * 5. Un tenant sans webhook_url est ignoré silencieusement
 * 6. Un tenant avec webhook mais sans secret est ignoré
 *
 * Lancer : npx tsx scripts/verifyWebhooks.ts
 */
import assert from 'node:assert/strict';
import { db } from './lib/testDb.js';
import { createTenant } from '../src/tenant/model.js';
import { dispatchWebhook, signWebhookPayload, getPendingWebhookDeliveries, replayWebhookDelivery } from '../src/services/webhooks.js';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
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
  await db.prepare('DELETE FROM webhook_deliveries').run();
  await db.prepare('DELETE FROM tenants').run();
}

console.log('— Phase 5 : Webhooks sortants —\n');
await cleanup();

async function main() {
  // --- 1. Signature HMAC ---
  await test('signWebhookPayload produit une signature HMAC-SHA256', () => {
    const secret = 'mon-secret-webhook';
    const payload = JSON.stringify({ event: 'document.generated', document_id: 42 });
    const sig = signWebhookPayload(secret, payload);
    assert.ok(sig.length === 64, 'signature doit faire 64 hex chars');
    assert.ok(/^[0-9a-f]+$/.test(sig), 'signature hexadécimale');
  });

  await test('signWebhookPayload est déterministe', () => {
    const secret = 'secret-test';
    const payload = '{"test":true}';
    const s1 = signWebhookPayload(secret, payload);
    const s2 = signWebhookPayload(secret, payload);
    assert.equal(s1, s2);
  });

  await test('signWebhookPayload diffère avec un autre secret', () => {
    const payload = '{"test":true}';
    const s1 = signWebhookPayload('secret-a', payload);
    const s2 = signWebhookPayload('secret-b', payload);
    assert.notEqual(s1, s2);
  });

  // --- 2. dispatchWebhook ---
  await test('dispatchWebhook ignore un tenant sans webhook_url', async () => {
    const t = await createTenant({ name: 'No Hook', slug: 'wh-no-hook', plan: 'starter' });
    await dispatchWebhook(t.id, 'document.generated' as any, { document_id: 1 });
  });

  await test('dispatchWebhook ignore un tenant avec URL mais sans secret', async () => {
    const t = await createTenant({ name: 'No Secret', slug: 'wh-no-secret', plan: 'starter' });
    await db.prepare('UPDATE tenants SET webhook_url = ? WHERE id = ?').run('https://example.com/hook', t.id);
    await dispatchWebhook(t.id, 'document.generated' as any, { document_id: 1 });
  });

  await test('dispatchWebhook crée une entrée en attente', async () => {
    const t = await createTenant({ name: 'With Hook', slug: 'wh-with-hook', plan: 'starter' });
    await db.prepare('UPDATE tenants SET webhook_url = ?, webhook_secret = ? WHERE id = ?').run(
      'https://example.com/webhook',
      'mon-secret',
      t.id
    );

    await dispatchWebhook(t.id, 'document.generated' as any, { document_id: 42, title: 'Test' });

    const deliveries = await getPendingWebhookDeliveries(t.id);
    assert.ok(deliveries.length >= 1);
    assert.equal(deliveries[0].event, 'document.generated');
    assert.equal(deliveries[0].attempts, 0);
  });

  await test('dispatchWebhook avec payload complexe', async () => {
    const t = await createTenant({ name: 'Complex', slug: 'wh-complex', plan: 'starter' });
    await db.prepare('UPDATE tenants SET webhook_url = ?, webhook_secret = ? WHERE id = ?').run(
      'https://example.com/webhook',
      'secret-complex',
      t.id
    );

    await dispatchWebhook(t.id, 'quota.threshold' as any, { tenant_id: t.id, usage_percent: 95, threshold: 80 });

    const deliveries = await getPendingWebhookDeliveries(t.id);
    const quotaDelivery = deliveries.find((d) => d.event === 'quota.threshold');
    assert.ok(quotaDelivery, 'livraison quota.threshold trouvée');
  });

  // --- 3. getPendingWebhookDeliveries ---
  await test('getPendingWebhookDeliveries filtre par tenant', async () => {
    const tA = await createTenant({ name: 'Tenant A', slug: 'wh-tenant-a', plan: 'starter' });
    const tB = await createTenant({ name: 'Tenant B', slug: 'wh-tenant-b', plan: 'starter' });
    await db.prepare('UPDATE tenants SET webhook_url = ?, webhook_secret = ? WHERE id = ?').run('https://a.com/hook', 'sec-a', tA.id);
    await db.prepare('UPDATE tenants SET webhook_url = ?, webhook_secret = ? WHERE id = ?').run('https://b.com/hook', 'sec-b', tB.id);

    await dispatchWebhook(tA.id, 'document.delivered' as any, { document_id: 1 });
    await dispatchWebhook(tB.id, 'document.delivered' as any, { document_id: 2 });

    const deliveriesA = await getPendingWebhookDeliveries(tA.id);
    const deliveriesB = await getPendingWebhookDeliveries(tB.id);

    assert.ok(deliveriesA.length >= 1);
    assert.ok(deliveriesB.length >= 1);
    assert.ok(deliveriesA.every((d) => d.event === 'document.delivered'));
    assert.ok(deliveriesB.every((d) => d.event === 'document.delivered'));
  });

  // --- 4. replayWebhookDelivery ---
  await test('replayWebhookDelivery rejoue une livraison échouée', async () => {
    const t = await createTenant({ name: 'Replay', slug: 'wh-replay', plan: 'starter' });
    await db.prepare('UPDATE tenants SET webhook_url = ?, webhook_secret = ? WHERE id = ?').run('https://example.com/replay', 'sec-replay', t.id);

    await dispatchWebhook(t.id, 'document.expired' as any, { document_id: 99 });
    const deliveries = await getPendingWebhookDeliveries(t.id);
    assert.ok(deliveries.length >= 1);

    const deliveryId = deliveries[0].id;
    await db.prepare("UPDATE webhook_deliveries SET status = 'failed', last_error = 'test' WHERE id = ?").run(deliveryId);

    const ok = await replayWebhookDelivery(deliveryId, t.id);
    assert.ok(ok);

    const after = await db.prepare('SELECT status FROM webhook_deliveries WHERE id = ?').get(deliveryId) as { status: string };
    assert.equal(after.status, 'pending');
  });

  await test('replayWebhookDelivery retourne false pour livraison inexistante', async () => {
    assert.equal(await replayWebhookDelivery(999999, 1), false);
  });

  // --- Nettoyage ---
  await cleanup();

  console.log(`\n${passed} réussis, ${failed} échoués sur ${passed + failed} tests.`);
  // Les retries de webhook sont fire-and-forget (setTimeout) — quitter proprement.
  if (failed > 0) process.exit(1);
  process.exit(0);
}

await main().catch((err) => {
  console.error('Erreur fatale:', err);
  process.exit(1);
});
