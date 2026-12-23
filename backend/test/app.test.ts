/**
 * Parcours HTTP : achat, webhook, génération, suppression, formats institutionnels.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { db, closePool } from '../src/db.js';
import { signToken, createRefreshToken } from '../src/middleware/auth.js';
import {
  creditPackages, deliveries, docFormatVariants, documents, documentVersions, paymentOrders,
  providers, refreshTokens, tenants, transactions, users, webhookDeliveries,
} from '../src/schema.js';
import { getSetting, setSetting } from '../src/services/settings.js';
import { replayWebhookDelivery, signWebhookPayload } from '../src/services/webhooks.js';

const SECRET = 'secret_webhook_de_test';
const servers: http.Server[] = [];
let base = '';
let userId = 0;
let userToken = '';
let adminToken = '';

async function listen(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function call(method: string, path: string, body?: unknown, token = userToken, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

const credits = async () => (await db.select().from(users).where(eq(users.id, userId)))[0].credits;

before(async () => {
  base = await listen(createApp());
  adminToken = signToken({ userId: 1, role: 'admin' } as Parameters<typeof signToken>[0]);
  await setSetting('kpay_webhook_secret', SECRET);
});

beforeEach(async () => {
  [{ id: userId }] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com`, name: 'Client', password_hash: 'x', credits: 20 }).returning({ id: users.id });
  userToken = signToken({ userId, role: 'user' } as Parameters<typeof signToken>[0]);
});

after(async () => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  await closePool();
});

test('base neuve : quatre packs payants en vente, aucun gratuit', async () => {
  const packs = await db.select().from(creditPackages).where(eq(creditPackages.is_active, true));
  assert.equal(packs.length, 4);
  assert.ok(packs.every((p) => p.price > 0));
});

test('achat simulé : permis en développement, refusé en production', async () => {
  const [pack] = await db.select().from(creditPackages).limit(1);
  const dev = await call('POST', '/api/credits/purchase', { package_id: pack.id });
  assert.equal(dev.status, 200);
  const balance = await credits();
  config.allowSimulatedPurchases = false;
  try {
    const prod = await call('POST', '/api/credits/purchase', { package_id: pack.id });
    assert.equal(prod.status, 400);
    assert.equal(prod.body.use_payments, true);
    assert.equal(await credits(), balance);
  } finally {
    config.allowSimulatedPurchases = true;
  }
});

test('webhook K-PAY : signature vérifiée sur les octets reçus', async () => {
  const refid = `REF${crypto.randomUUID()}`;
  await db.insert(paymentOrders).values({ user_id: userId, package_id: 1, kpay_payment_id: refid, amount: 1000, currency: 'XAF', status: 'processing', metadata: { credits: 30, packageName: 'P' } });
  // Espaces et ordre propres à l'émetteur : un ré-encodage changerait la signature.
  const raw = `{ "refid": "${refid}",  "tid": "T1", "statusid": "01", "statusdesc": "ok" }`;
  const sign = (s: string) => crypto.createHmac('sha256', SECRET).update(s).digest('hex');
  const forged = await call('POST', '/api/payments/webhook/kpay', raw, '', { 'x-kpay-signature': sign('autre') });
  assert.equal(forged.status, 500);
  assert.equal(await credits(), 20);
  const ok = await call('POST', '/api/payments/webhook/kpay', raw, '', { 'x-kpay-signature': sign(raw) });
  assert.equal(ok.status, 200);
  assert.equal(await credits(), 50);
});

test('historique : les transactions les plus récentes d’abord', async () => {
  await db.insert(transactions).values(Array.from({ length: 105 }, (_, i) => ({ user_id: userId, amount: 1, type: 'bonus', description: `n${i}` })));
  const { body } = await call('GET', '/api/credits/transactions');
  assert.equal(body.transactions[0].description, 'n104');
});

test('double clic sur « Générer » : une seule génération facturée', async () => {
  const ai = await listen((_req, res) => {
    setTimeout(() => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ id: 'x', object: 'chat.completion', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '::body\nBonjour\n::' } }] }));
    }, 150);
  });
  await db.update(providers).set({ base_url: ai, api_key: 'k', is_active: true, type: 'openai' });
  const created = await call('POST', '/api/documents', { document_type_id: 1, data: {} });
  assert.equal(created.status, 201);
  const id = created.body.document.id;
  const results = await Promise.all([1, 2, 3].map(() => call('POST', `/api/documents/${id}/generate`)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
  const charges = (await db.select().from(transactions).where(eq(transactions.user_id, userId))).filter((t) => t.type === 'charge');
  assert.equal(charges.length, 1);
  assert.equal(await credits(), 20 + charges[0].amount);
});

test('suppression du document puis du compte : aucun contenu ne reste', async () => {
  const [doc] = await db.insert(documents).values({ user_id: userId, document_type_id: 1, title: 'T', content: 'privé' }).returning();
  const [doc2] = await db.insert(documents).values({ user_id: userId, document_type_id: 1, title: 'T2' }).returning();
  for (const d of [doc, doc2]) {
    await db.insert(documentVersions).values({ document_id: d.id, version: 1, content: 'privé' });
    await db.insert(deliveries).values({ document_id: d.id, user_id: userId });
  }
  await createRefreshToken(userId);
  assert.equal((await call('DELETE', `/api/documents/${doc.id}`)).status, 200);
  assert.equal((await db.select().from(documentVersions).where(eq(documentVersions.document_id, doc.id))).length, 0);
  assert.equal((await call('DELETE', '/api/user/account')).status, 200);
  assert.equal((await db.select().from(documentVersions).where(eq(documentVersions.document_id, doc2.id))).length, 0);
  assert.equal((await db.select().from(deliveries).where(eq(deliveries.user_id, userId))).length, 0);
  assert.equal((await db.select().from(refreshTokens).where(eq(refreshTokens.user_id, userId))).length, 0);
});

test('admin : modifier un format sans toucher au spec le conserve', async () => {
  const spec = { recipient: 'Madame la Directrice', required_mentions: ['Numéro de récépissé'] };
  const created = await call('POST', '/api/admin/format-variants', { document_type_id: 1, spec }, adminToken);
  assert.equal(created.status, 201);
  assert.equal(created.body.format_variant.spec.recipient, spec.recipient);
  const id = created.body.format_variant.id;
  const [before] = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, id));
  for (const method of ['PATCH', 'PUT']) {
    const res = await call(method, `/api/admin/format-variants/${id}`, { notes: 'relu' }, adminToken);
    if (res.status === 404 && /Route/.test(res.body.error)) continue;
    assert.equal(res.status, 200);
    assert.equal(res.body.format_variant.notes, 'relu');
    assert.deepEqual(res.body.format_variant.spec.required_mentions, spec.required_mentions);
  }
  const [row] = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, id));
  assert.equal(row.notes, 'relu');
  assert.deepEqual(row.spec, before.spec);
});

test('webhook sortant rejoué : le contenu d’origine, correctement signé', async () => {
  const received = new Promise<{ body: string; signature: string }>((resolve) => {
    listen((req, res) => {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        res.end('ok');
        resolve({ body, signature: String(req.headers['x-binndi-signature']) });
      });
    }).then(async (url) => {
      const [tenant] = await db.insert(tenants).values({ name: 'T', slug: `t-${crypto.randomUUID()}`, webhook_url: url, webhook_secret: 'secret-tenant' }).returning();
      const [delivery] = await db.insert(webhookDeliveries).values({ tenant_id: tenant.id, event: 'document.generated', payload: { id: 7 }, status: 'failed' }).returning();
      assert.equal(await replayWebhookDelivery(delivery.id, tenant.id), true);
    });
  });
  const { body, signature } = await received;
  assert.deepEqual(JSON.parse(body), { id: 7 });
  assert.equal(signature, `sha256=${signWebhookPayload('secret-tenant', body)}`);
});

test('réglage inconnu : pas de valeur', async () => {
  assert.equal(await getSetting('inexistant'), null);
});
