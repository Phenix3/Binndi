/**
 * Vérification de la boucle d'acceptation (B4) — exécuté sans clé IA.
 * Usage : cd backend && npx tsx scripts/verifyAcceptance.ts
 *
 * Couvre : création d'une remise à la délivrance et au renouvellement (une ligne par
 * période de validité), tie-break de la dernière remise, verdict post-livraison
 * (accepté / refusé avec motif fermé), remplacement du verdict, garde-fous (statut,
 * remise absente, motif requis), agrégations admin (taux = acceptés / verdicts),
 * ventilation des motifs, troncature du détail.
 */
import { db } from './lib/testDb.js';
import {
  createDelivery,
  latestDelivery,
  recordFeedback,
  acceptanceStats,
  recentRejections,
  FeedbackError,
  rejectionReasonLabel,
  isRejectionReason,
} from '../src/services/acceptance.js';
import { REJECTION_REASONS } from '../src/types.js';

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

// Nettoyage initial : rend le test idempotent même après un run interrompu
// (les documents de test sont identifiés par leur titre, cascade sur deliveries).
await db.prepare("DELETE FROM documents WHERE title = 'Test acceptation'").run();

async function insertDoc(status: string, country: string | null = 'CM'): Promise<number> {
  const info = await db.prepare(
    `INSERT INTO documents (user_id, document_type_id, title, name, status, data, language, country, version)
     VALUES (1, 1, 'Test acceptation', 'test', ?, '{}', 'fr', ?, 1)`
  ).run(status, country);
  return info.lastInsertRowid;
}

async function errorStatus(fn: () => unknown): Promise<number | null> {
  try {
    await fn();
    return null;
  } catch (err) {
    return err instanceof FeedbackError ? err.status : null;
  }
}

console.log('=== Constantes et libellés ===');
check(isRejectionReason('structure'), 'structure est un motif fermé');
check(!isRejectionReason('autre-chose'), 'motif hors catégories rejeté');
check(REJECTION_REASONS.length === 6, `6 motifs fermés (got ${REJECTION_REASONS.length})`);
check(rejectionReasonLabel('mentions') === 'rej:mentions', 'libellé trDb rej:mentions');

console.log('=== Création de remise (délivrance) ===');
const docA = await insertDoc('generated');
await createDelivery(docA);
let d1 = await latestDelivery(docA);
check(d1 !== null, 'délivrance → une remise créée');
check(d1!.document_id === docA, 'remise rattachée au bon document');
check(d1!.accepted === null, 'verdict non renseigné au départ');
check(d1!.format_variant_id === null, 'format_variant_id nul (aucun variant stocké)');
check(d1!.feedback_at === null, 'feedback_at nul au départ');
const firstDeliveryId = d1!.id;

console.log('=== Renouvellement = nouvelle remise ===');
// Dans le flux réel, un renouvellement produit un document au statut renewed.
await db.prepare("UPDATE documents SET status = 'renewed' WHERE id = ?").run(docA);
await createDelivery(docA);
const d2 = await latestDelivery(docA);
check(d2 !== null && d2.id > firstDeliveryId, 'renouvellement → NOUVELLE remise (id supérieur)');
check(d2!.id === firstDeliveryId + 1, 'tie-break : dernière remise = id maximal (D5)');

console.log('=== Verdict accepté ===');
const fb1 = await recordFeedback(docA, 1, { accepted: true });
check(fb1.accepted === true, 'accepted → true');
check(fb1.rejection_reason === null, 'rejection_reason null si accepté');
check(fb1.feedback_at !== null, 'feedback_at posé');
check(fb1.id === d2!.id, 'verdict posé sur la DERNIÈRE remise');

console.log('=== Verdict refusé : garde-fous ===');
const fb2 = await recordFeedback(docA, 1, { accepted: false, rejection_reason: 'mentions', details: 'Mention de la référence absente' });
check(fb2.accepted === false, 'refus posé');
check(fb2.rejection_reason === 'mentions', 'motif fermé conservé');
check(fb2.details === 'Mention de la référence absente', 'détail conservé');
check(
  await errorStatus(async () => await recordFeedback(docA, 1, { accepted: false })) === 400,
  'refus sans motif → 400'
);
check(
  await errorStatus(async () => await recordFeedback(docA, 1, { accepted: false, rejection_reason: 'bogus' as never })) === 400,
  'motif hors catégories → 400'
);

console.log('=== Remplacement du verdict (réversible, D2) ===');
const fb3 = await recordFeedback(docA, 1, { accepted: true });
check(fb3.id === fb2.id, 'nouveau verdict sur la MÊME remise (remplacement)');
check(fb3.accepted === true && fb3.rejection_reason === null, 'verdict remplacé (accepté après refus)');
check(fb3.feedback_at !== null, 'feedback_at mis à jour');

console.log('=== Garde-fous de statut / appartenance ===');
const draft = await insertDoc('draft');
await createDelivery(draft);
check(
  await errorStatus(async () => await recordFeedback(draft, 1, { accepted: true })) === 409,
  'feedback sur brouillon → 409'
);
const archived = await insertDoc('archived');
await createDelivery(archived);
check(
  await errorStatus(async () => await recordFeedback(archived, 1, { accepted: true })) === 409,
  'feedback sur document archivé → 409'
);
const other = await insertDoc('delivered');
await createDelivery(other);
check(
  await errorStatus(async () => await recordFeedback(other, 999, { accepted: true })) === 404,
  'feedback d’un autre utilisateur → 404'
);
check(
  await errorStatus(async () => await recordFeedback(other, 1, { accepted: true })) === null,
  'verdict posé normalement par le propriétaire'
);

console.log('=== Invariant : un feedback ne crée jamais de remise (D7) ===');
const docNoDelivery = await insertDoc('delivered');
const beforeCount = (await db.prepare('SELECT COUNT(*) c FROM deliveries WHERE document_id = ?').get(docNoDelivery) as { c: number }).c;
check(
  await errorStatus(async () => await recordFeedback(docNoDelivery, 1, { accepted: true })) === 409,
  'feedback sans remise → 409'
);
const afterCount = (await db.prepare('SELECT COUNT(*) c FROM deliveries WHERE document_id = ?').get(docNoDelivery) as { c: number }).c;
check(beforeCount === 0 && afterCount === 0, 'aucune ligne créée par un feedback (D7)');

console.log('=== Troncature du détail ===');
const longDetails = 'x'.repeat(800);
const fbLong = await recordFeedback(other, 1, { accepted: false, rejection_reason: 'autre', details: longDetails });
check(fbLong.details !== null && fbLong.details.length === 500, 'détail tronqué à 500 caractères');

console.log('=== Agrégations admin (D6) ===');
// docA : 1 remise (dernier verdict : accepté) ; other : 1 remise (refusé) ; draft/archived : remises sans verdict.
const stats = await acceptanceStats();
check(stats.total === 5, `total remises = 5 (got ${stats.total})`);
check(stats.answered === 2, `verdicts renseignés = 2 (got ${stats.answered})`);
check(stats.accepted === 1, `acceptés = 1 (got ${stats.accepted})`);
check(stats.rejected === 1, `refusés = 1 (got ${stats.rejected})`);
check(stats.acceptance_rate === 50, `taux = acceptés / verdicts = 50% (got ${stats.acceptance_rate})`);
check(stats.by_type.length >= 1 && stats.by_type[0].total === 5, 'by_type regroupe toutes les remises');
check(stats.by_country.length >= 1, 'by_country présent');
const reasons = stats.rejection_reasons;
check(reasons.some((r) => r.reason === 'autre' && r.count === 1), 'ventilation : 1 refus « autre »');
check(!reasons.some((r) => r.reason === 'mentions'), 'ventilation : le refus « mentions » remplacé par un verdict accepté n’est plus compté');
const recent = await recentRejections(15);
check(recent.some((r) => r.document_id === other), 'rejets récents : document refusé listé');
check(recent[0].rejection_reason !== null, 'motif exposé dans la liste des rejets');

console.log('=== Nettoyage ===');
await db.prepare('DELETE FROM documents WHERE id IN (?, ?, ?, ?, ?)').run(docA, draft, archived, other, docNoDelivery);
check(
  (await db.prepare('SELECT COUNT(*) c FROM deliveries').get() as { c: number }).c === 0,
  'remises supprimées en cascade avec les documents'
);

console.log(`\n${pass}/${pass + fail} vérifications de la boucle d'acceptation OK.`);
if (fail > 0) process.exit(1);
