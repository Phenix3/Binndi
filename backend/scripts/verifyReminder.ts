/**
 * Vérification de la relance du sondage d'acceptation par e-mail (B4, phase 3).
 * Exécuté sans clé IA et SANS SMTP : le balayage reçoit un `sender` enregistreur.
 * Usage : cd backend && npx tsx scripts/verifyReminder.ts
 *
 * Couvre : builder d'e-mail pur (sujet, corps, HTML escapé), éligibilité
 * `pendingAcceptanceReminders` (statut, verdict, déjà relancée, ancienneté),
 * balayage `sweepAcceptanceReminders` (envoi unique + reminded_at, second balayage
 * vide, days=0 désactivé, échec d'envoi sans marquage).
 */
import { db } from './lib/testDb.js';
import { buildAcceptanceReminderMail } from '../src/services/mailer.js';
import { pendingAcceptanceReminders, markDeliveryReminded, sweepAcceptanceReminders } from '../src/services/acceptance.js';
import type { ReminderMail } from '../src/services/acceptance.js';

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

// Nettoyage initial : rend le test idempotent même après un run interrompu.
await db.prepare("DELETE FROM documents WHERE title = 'Test relance'").run();

console.log('=== Builder d’e-mail pur ===');
const mail = buildAcceptanceReminderMail({
  userName: 'Awa',
  userEmail: 'awa@exemple.com',
  siteName: 'Binndi',
  docTitle: 'Attestation <b> de résidence',
  typeName: 'Attestation',
  days: 7,
});
check(mail.to === 'awa@exemple.com', 'destinataire = e-mail de l’utilisateur');
check(mail.subject.includes('Attestation') && mail.subject.includes('a-t-il été accepté'), 'sujet contient le titre du document');
check(mail.text.includes('Awa'), 'corps texte contient le prénom');
check(mail.text.includes('Attestation') && mail.text.includes('7 jours'), 'corps texte contient le titre et le délai');
check(mail.text.includes('(Attestation)'), 'le type apparaît dans le corps');
check(!mail.html.includes('<b>') && mail.html.includes('&lt;b&gt;'), 'HTML : titre échappé (pas de HTML brut)');
const mail1 = buildAcceptanceReminderMail({ userName: 'Awa', userEmail: 'a@x.com', siteName: 'Binndi', docTitle: 'T', days: 1 });
check(mail1.text.includes('1 jour'), 'singulier « 1 jour »');

console.log('=== Fixtures ===');
const insertDoc = async (status: string): Promise<number> => {
  const info = await db.prepare(
    `INSERT INTO documents (user_id, document_type_id, title, name, status, data, language, country, version)
     VALUES (1, 1, 'Test relance', 'test', ?, '{}', 'fr', 'Cameroun', 1)`
  ).run(status);
  return info.lastInsertRowid;
};
const insertDelivery = async (docId: number, opts: { daysAgo?: number; accepted?: boolean; reminded?: boolean } = {}): Promise<number> => {
  const accepted = opts.accepted === undefined ? null : opts.accepted ? 1 : 0;
  const feedback = opts.accepted === undefined ? null : new Date();
  const reminded = opts.reminded ? new Date() : null;
  const cols = '(document_id, user_id, format_variant_id, accepted, feedback_at, reminded_at, created_at)';
  const createdAt = new Date(Date.now() - (opts.daysAgo ?? 0) * 86_400_000);
  const info = await db.prepare(`INSERT INTO deliveries ${cols} VALUES (?, 1, NULL, ?, ?, ?, ?)`).run(docId, accepted, feedback, reminded, createdAt);
  return Number(info.lastInsertRowid);
};

const docDelivered = await insertDoc('delivered');
const dDelivered = await insertDelivery(docDelivered, { daysAgo: 10 });
const docRenewed = await insertDoc('renewed');
const dRenewed = await insertDelivery(docRenewed, { daysAgo: 12 });
const docArchived = await insertDoc('archived');
await insertDelivery(docArchived, { daysAgo: 10 });
const docGenerated = await insertDoc('generated');
await insertDelivery(docGenerated, { daysAgo: 10 });
const docAnswered = await insertDoc('delivered');
await insertDelivery(docAnswered, { daysAgo: 10, accepted: true });
const docReminded = await insertDoc('delivered');
await insertDelivery(docReminded, { daysAgo: 10, reminded: true });
const docRecent = await insertDoc('delivered');
await insertDelivery(docRecent, { daysAgo: 0 });

console.log('=== Éligibilité (days = 7) ===');
const pending = await pendingAcceptanceReminders(7);
const mine = pending.filter((p) => p.doc_title === 'Test relance');
check(mine.length === 2, `2 remises éligibles (got ${mine.length})`);
check(mine.some((p) => p.document_id === docDelivered), 'document delivered vieux → éligible');
check(mine.some((p) => p.document_id === docRenewed), 'document renewed vieux → éligible');
check(!mine.some((p) => p.document_id === docArchived), 'document archivé → exclu');
check(!mine.some((p) => p.document_id === docGenerated), 'document non délivré → exclu');
check(!mine.some((p) => p.document_id === docAnswered), 'verdict posé → exclu');
check(!mine.some((p) => p.document_id === docReminded), 'déjà relancée → exclue');
check(!mine.some((p) => p.document_id === docRecent), 'remise trop récente → exclue');
check(mine.some((p) => p.user_email.length > 0 && p.type_name !== null), 'adresse e-mail et type exposés');
check((await pendingAcceptanceReminders(0)).length === 0, 'days = 0 → aucune remise (désactivé)');

console.log('=== Balayage : envoi unique + reminded_at ===');
const sent: ReminderMail[] = [];
const recorder: (m: ReminderMail) => Promise<void> = async (m) => {
  sent.push(m);
};
const n1 = await sweepAcceptanceReminders(7, recorder);
check(n1 === 2, `2 e-mails envoyés (got ${n1})`);
check(sent.length === 2 && sent[0].subject.includes('a-t-il été accepté'), 'sujet de relance correct');
check(
  (await db.prepare('SELECT reminded_at FROM deliveries WHERE id = ?').get(dDelivered) as { reminded_at: string | null }).reminded_at !== null &&
    (await db.prepare('SELECT reminded_at FROM deliveries WHERE id = ?').get(dRenewed) as { reminded_at: string | null }).reminded_at !== null,
  'reminded_at posé après envoi (les deux remises)'
);
const n2 = await sweepAcceptanceReminders(7, recorder);
check(n2 === 0, 'second balayage → 0 envoi (pas de re-relance)');
const n3 = await sweepAcceptanceReminders(0, recorder);
check(n3 === 0, 'days = 0 → balayage désactivé');

console.log('=== Échec d’envoi : pas de marquage ===');
const docFail = await insertDoc('delivered');
const dFail = await insertDelivery(docFail, { daysAgo: 10 });
const failing: (m: ReminderMail) => Promise<void> = async () => {
  throw new Error('SMTP indisponible');
};
const n4 = await sweepAcceptanceReminders(7, failing);
check(n4 === 0, 'envoi en échec → 0 compté');
check(
  (await db.prepare('SELECT reminded_at FROM deliveries WHERE id = ?').get(dFail) as { reminded_at: string | null }).reminded_at === null,
  'remise non marquée après échec (reste éligible)'
);
const n5 = await sweepAcceptanceReminders(7, recorder);
check(n5 === 1 && sent.some((m) => m.to.length > 0), 'relance retentée au balayage suivant (1 envoi)');
check(
  (await db.prepare('SELECT reminded_at FROM deliveries WHERE id = ?').get(dFail) as { reminded_at: string | null }).reminded_at !== null,
  'remise marquée après envoi réussi'
);

console.log('=== markDeliveryReminded (unitaire) ===');
const docM = await insertDoc('delivered');
const dM = await insertDelivery(docM, { daysAgo: 10 });
await markDeliveryReminded(dM);
check(
  (await db.prepare('SELECT reminded_at FROM deliveries WHERE id = ?').get(dM) as { reminded_at: string | null }).reminded_at !== null,
  'marquage direct fonctionne'
);

console.log('=== Nettoyage ===');
await db.prepare('DELETE FROM documents WHERE title = ?').run('Test relance');
check(
  (await db.prepare("SELECT COUNT(*) c FROM documents WHERE title = 'Test relance'").get() as { c: number }).c === 0,
  'documents de test supprimés (remises en cascade)'
);

console.log(`\n${pass}/${pass + fail} vérifications de la relance du sondage OK.`);
if (fail > 0) process.exit(1);
