/**
 * Lance les suites de vérification (scripts/verify*.ts) et les tests (test/*.test.ts)
 * en parallèle, chacun sur sa propre base PostgreSQL jetable.
 *
 *   npm test                     toutes les suites
 *   npm test -- payment webhook  seulement celles dont le nom contient un des mots
 *
 * Le serveur vient de TEST_DATABASE_URL (défaut : postgres@127.0.0.1:5432). Son rôle doit
 * pouvoir créer des bases. Aucune base existante n'est ouverte ni modifiée : le script crée
 * une base modèle (migrations + seed), la clone par suite, puis supprime ce qu'il a créé.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const backend = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverUrl = process.env.TEST_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5432/postgres';
const runId = `binndi_test_${crypto.randomBytes(4).toString('hex')}`;
const template = `${runId}_modele`;
const CONCURRENCY = Math.max(1, Math.min(4, os.availableParallelism() - 1));
const SUITE_TIMEOUT_MS = 90_000;

const filters = process.argv.slice(2).map((f) => f.toLowerCase());
const list = (dir, pattern) =>
  fs.existsSync(path.join(backend, dir))
    ? fs.readdirSync(path.join(backend, dir)).filter((f) => pattern.test(f)).map((f) => `${dir}/${f}`)
    : [];
const suites = [...list('scripts', /^verify.*\.ts$/), ...list('test', /\.test\.ts$/)]
  .filter((s) => filters.length === 0 || filters.some((f) => s.toLowerCase().includes(f)));

function urlFor(database) {
  const url = new URL(serverUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

function run(args, database) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, ['--import', 'tsx', ...args], {
      cwd: backend,
      env: { ...process.env, NODE_ENV: 'test', LOG_LEVEL: process.env.LOG_LEVEL || 'silent', DATABASE_URL: urlFor(database) },
    });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, SUITE_TIMEOUT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) output += `\nInterrompu après ${SUITE_TIMEOUT_MS / 1000} s.`;
      resolve({ ok: code === 0 && !timedOut, output, seconds: ((Date.now() - started) / 1000).toFixed(1) });
    });
  });
}

if (suites.length === 0) {
  console.error('Aucune suite ne correspond.');
  process.exit(1);
}

const admin = new pg.Client({ connectionString: serverUrl });
await admin.connect();
const created = [];
// CREATE DATABASE … TEMPLATE exige qu'aucune autre copie du modèle ne soit en cours.
let creating = Promise.resolve();
function createDatabase(name, from) {
  creating = creating.then(async () => {
    await admin.query(`CREATE DATABASE "${name}"${from ? ` TEMPLATE "${from}"` : ''}`);
    created.push(name);
  });
  return creating;
}

let failed = 0;
try {
  await createDatabase(template);
  const prepared = await run(['scripts/lib/prepareDb.ts'], template);
  if (!prepared.ok) throw new Error(`Préparation de la base modèle impossible :\n${prepared.output}`);

  const queue = [...suites];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let suite = queue.shift(); suite; suite = queue.shift()) {
      const database = `${runId}_${path.basename(suite).replace(/\W+/g, '_').toLowerCase()}`;
      await createDatabase(database, template);
      const result = await run(suite.startsWith('test/') ? ['--test', suite] : [suite], database);
      if (!result.ok) failed++;
      console.log(`${result.ok ? '✅' : '❌'} ${suite} (${result.seconds} s)`);
      if (!result.ok || process.env.VERBOSE) console.log(result.output.replace(/^/gm, '    '));
    }
  }));
} finally {
  await creating.catch(() => {});
  for (const name of created.reverse()) await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.end();
}

console.log(failed ? `\n${failed}/${suites.length} suite(s) en échec.` : `\n${suites.length} suite(s) réussie(s).`);
process.exit(failed ? 1 : 0);
