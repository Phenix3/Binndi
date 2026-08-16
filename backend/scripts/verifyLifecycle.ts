/**
 * Vérification du cycle de vie documentaire (B3) — exécuté sans clé IA.
 * Usage : cd backend && npx tsx scripts/verifyLifecycle.ts
 *
 * Couvre : transitions de statut verrouillées, versionnage (version N = instantané de la
 * N-ième mutation), délivrance (validité par défaut + personnalisée), renouvellement,
 * archivage (terminal), restauration de version, calculs d'expiration.
 */
import { db } from '../src/db.js';
import {
  canTransition,
  assertTransition,
  deliverDocument,
  archiveDocument,
  recordVersion,
  listVersions,
  restoreVersion,
  daysUntilExpiry,
  expiringDocuments,
  expiredDocuments,
  DEFAULT_VALIDITY_DAYS,
} from '../src/services/lifecycle.js';

let pass = 0;
let fail = 0;
function check(cond: boolean, label: string): void {
  if (cond) {
    pass++;
    console.log(`  ✅ ${label}`);
  } else {
    fail++;
    console.error(`  ❌ ${label}`);
  }
}

// ---------- Préparation : un document de test isolé ----------
db.prepare(`INSERT INTO documents (user_id, document_type_id, title, name, status, data, language, version)
            VALUES (1, 1, 'Test cycle de vie', 'test', 'draft', '{}', 'fr', 0)`).run();
const docId = (db.prepare('SELECT last_insert_rowid() as id').get() as { id: number }).id;

console.log('=== Transitions de statut (règles verrouillées) ===');
check(canTransition('draft', 'generating'), 'draft → generating autorisée');
check(canTransition('generated', 'delivered'), 'generated → delivered autorisée');
check(canTransition('delivered', 'generating'), 'delivered → generating (renouvellement) autorisée');
check(canTransition('generated', 'archived'), 'generated → archived autorisée');
check(canTransition('delivered', 'archived'), 'delivered → archived autorisée');
check(canTransition('renewed', 'archived'), 'renewed → archived autorisée');
check(!canTransition('archived', 'generating'), 'archived → generating refusée (terminal)');
check(!canTransition('archived', 'delivered'), 'archived → delivered refusée (terminal)');
check(!canTransition('draft', 'delivered'), 'draft → delivered refusée (délivrance seulement après génération)');
check(!canTransition('generated', 'error'), 'generated → error refusée (seul generating échoue)');
let threw = false;
try {
  assertTransition('draft', 'delivered');
} catch {
  threw = true;
}
check(threw, 'assertTransition lève sur transition invalide');

console.log('=== Versionnage ===');
const v1 = recordVersion(docId, 'generated', 'Contenu v1', 100, null);
check(v1.version === 1, '1re génération → version 1');
const v2 = recordVersion(docId, 'rework', 'Contenu v2', 90, null);
check(v2.version === 2, 'modification → version 2');
const versions = listVersions(docId);
check(versions.length === 2, `historique : 2 versions (got ${versions.length})`);
check(versions[0].version === 2 && versions[0].source === 'rework', 'tri descendant, source rework en tête');
check(versions[1].content === 'Contenu v1' && versions[1].source === 'generated', 'v1 conserve son contenu et sa source');

console.log('=== Délivrance ===');
db.prepare(`UPDATE documents SET status = 'generated', content = 'Contenu v2' WHERE id = ?`).run(docId);
const delivered = deliverDocument(docId);
check(delivered.status === 'delivered', 'statut → delivered');
check(delivered.delivered_at !== null, 'delivered_at renseigné');
check(delivered.expires_at !== null, 'expires_at renseigné');
check(
  daysUntilExpiry(delivered) !== null && daysUntilExpiry(delivered)! <= DEFAULT_VALIDITY_DAYS,
  `validité par défaut ~ ${DEFAULT_VALIDITY_DAYS} j`
);
db.prepare(`UPDATE documents SET status = 'generated' WHERE id = ?`).run(docId);
const deliveredShort = deliverDocument(docId, 30);
check(daysUntilExpiry(deliveredShort)! <= 30, 'validité personnalisée (30 j) respectée');
threw = false;
try {
  deliverDocument(docId); // already delivered → delivered n'est pas dans les transitions de delivered
} catch {
  threw = true;
}
check(threw, 'double délivrance refusée');

console.log('=== Renouvellement (via generating) ===');
db.prepare(`UPDATE documents SET status = 'generated' WHERE id = ?`).run(docId);
const renewed = recordVersion(docId, 'renewed', 'Contenu v3 (renouvelé)', 95, null);
check(renewed.version === 3, 'renouvellement → version 3');

console.log('=== Archivage ===');
db.prepare(`UPDATE documents SET status = 'delivered' WHERE id = ?`).run(docId);
const archived = archiveDocument(docId);
check(archived.status === 'archived', 'statut → archived');
check(archived.archived_at !== null, 'archived_at renseigné');
threw = false;
try {
  archiveDocument(docId); // archived → archived refusée
} catch {
  threw = true;
}
check(threw, 'double archivage refusé');
threw = false;
try {
  restoreVersion(docId, 1); // archivé → restauration refusée
} catch {
  threw = true;
}
check(threw, 'restauration refusée sur document archivé');

console.log('=== Restauration ===');
db.prepare(`UPDATE documents SET status = 'generated' WHERE id = ?`).run(docId);
const restored = restoreVersion(docId, 1);
check(restored.content === 'Contenu v1', 'contenu restauré = v1');
check(restored.version === 4, 'restauration → nouvelle version 4');
const afterRestore = listVersions(docId);
check(afterRestore[0].source === 'restore', 'source restore en tête d’historique');

console.log('=== Expiration ===');
const expired = db.prepare(`INSERT INTO documents (user_id, document_type_id, title, name, status, data, language, expires_at)
                            VALUES (1, 1, 'Doc expiré', 'expired', 'delivered', '{}', 'fr', ?)`).run(
  new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString()
);
const expiredId = (db.prepare('SELECT last_insert_rowid() as id').get() as { id: number }).id;
const exp = expiringDocuments(10);
check(exp.some((d) => d.id === expiredId), 'document expiré listé dans expiringDocuments(10)');
const exd = expiredDocuments();
check(exd.some((d) => d.id === expiredId), 'document expiré listé dans expiredDocuments()');
const fresh = db.prepare(`INSERT INTO documents (user_id, document_type_id, title, name, status, data, language, expires_at)
                          VALUES (1, 1, 'Doc frais', 'fresh', 'delivered', '{}', 'fr', ?)`).run(
  new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString()
);
const freshId = (db.prepare('SELECT last_insert_rowid() as id').get() as { id: number }).id;
check(!expiringDocuments(10).some((d) => d.id === freshId), 'document frais (60 j) exclu de expiringDocuments(10)');
check(!expiredDocuments().some((d) => d.id === freshId), 'document frais exclu de expiredDocuments()');

console.log('=== Nettoyage ===');
db.prepare('DELETE FROM documents WHERE id IN (?, ?, ?)').run(docId, expiredId, freshId);
check(
  (db.prepare('SELECT COUNT(*) c FROM document_versions WHERE document_id = ?').get(docId) as { c: number }).c === 0,
  'versions supprimées en cascade avec le document'
);

console.log(`\n${pass}/${pass + fail} vérifications du cycle de vie OK.`);
if (fail > 0) process.exit(1);
