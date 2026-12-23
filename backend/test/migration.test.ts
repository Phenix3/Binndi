/**
 * Migration 0002 sur des données abîmées par le passage à PostgreSQL :
 * JSON encodé deux fois, metadata devenue un tableau, lignes orphelines.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, test } from 'node:test';
import { Client } from 'pg';
import { config } from '../src/config.js';

const client = new Client({ connectionString: config.databaseUrl });
after(() => client.end());

test('répare les données existantes et rétablit les cascades', async () => {
  await client.connect();
  const one = async (sql: string) => (await client.query(sql)).rows[0];

  // Retour à l'état d'avant la migration.
  await client.query(`
    ALTER TABLE deliveries DROP CONSTRAINT deliveries_document_id_documents_id_fk;
    ALTER TABLE document_versions DROP CONSTRAINT document_versions_document_id_documents_id_fk;
    ALTER TABLE refresh_tokens DROP CONSTRAINT refresh_tokens_user_id_users_id_fk;
    ALTER TABLE variant_suggestions DROP CONSTRAINT variant_suggestions_variant_id_doc_format_variants_id_fk;
    INSERT INTO credit_packages (name, credits, price) VALUES ('Crédits initiaux', 500, 0);
    INSERT INTO documents (id, user_id, document_type_id, title, data) VALUES (9001, 1, 1, 'T', to_jsonb('{"nom":"Awa"}'::text));
    INSERT INTO document_versions (document_id, version, content) VALUES (9001, 1, 'gardé'), (9999, 1, 'orphelin');
    INSERT INTO doc_format_variants (id, document_type_id, spec) VALUES (9001, 1, to_jsonb('[object Object]'::text));
  `);
  const insert = 'INSERT INTO payment_orders (id, user_id, package_id, amount, currency, metadata) VALUES ($1, 1, 1, 10, $2, $3)';
  const encoded = JSON.stringify(JSON.stringify({ refId: 'R', provider: 'orange_cmr' }));
  await client.query(insert, [9001, 'XAF', encoded]);
  await client.query(insert, [9002, 'XAF', encoded]);
  await client.query(`UPDATE payment_orders SET metadata = metadata || '{"error":"a"}'::jsonb || '{"error":"b"}'::jsonb WHERE id = 9002`);
  assert.equal((await one('SELECT jsonb_typeof(metadata) t FROM payment_orders WHERE id = 9002')).t, 'array');

  const migration = fs.readFileSync(new URL('../drizzle/0002_retablir_cascades_et_json.sql', import.meta.url), 'utf8');
  for (const statement of migration.split('--> statement-breakpoint')) await client.query(statement);

  assert.deepEqual((await one('SELECT metadata FROM payment_orders WHERE id = 9001')).metadata, { refId: 'R', provider: 'orange_cmr' });
  assert.deepEqual((await one('SELECT metadata FROM payment_orders WHERE id = 9002')).metadata, { refId: 'R', provider: 'orange_cmr', error: 'b' });
  assert.deepEqual((await one('SELECT data FROM documents WHERE id = 9001')).data, { nom: 'Awa' });
  assert.equal((await one(`SELECT is_active FROM credit_packages WHERE name = 'Crédits initiaux'`)).is_active, false);
  const versions = (await client.query('SELECT content FROM document_versions')).rows;
  assert.deepEqual(versions, [{ content: 'gardé' }]);
  await client.query('DELETE FROM documents WHERE id = 9001');
  assert.equal((await client.query('SELECT 1 FROM document_versions')).rowCount, 0);
});
