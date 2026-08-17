/**
 * Vérification de l'enrichissement semi-automatique des variants depuis les rejets (B4, phase 3).
 * Exécuté sans clé IA. Usage : cd backend && npx tsx scripts/verifyEnrichment.ts
 *
 * Couvre : extraction pure des candidats (n-grammes, stopwords, seuil de fréquence, redondance,
 * frontières de phrase), agrégation `rejectionInsights` (groupement par variant / sans variant,
 * motifs, candidats), application `applyVariantSuggestion` (écriture spec + audit, garde-fous
 * 404/400/409, `already_applied`).
 */
import { db } from '../src/db.js';
import { extractCandidatePhrases, rejectionInsights, applyVariantSuggestion, EnrichmentError } from '../src/services/enrichment.js';
import type { EnrichmentKind } from '../src/types.js';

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
db.prepare("DELETE FROM documents WHERE title = 'Test enrichissement'").run();
db.prepare("DELETE FROM doc_format_variants WHERE notes = 'variant-test-enrichissement'").run();

// ---------- Extraction pure ----------
console.log('=== Extraction pure : fréquence multi-détails ===');
const d1 = ['veuillez ajouter le numéro de récépissé', 'il manque le numéro de récépissé', 'le numéro de récépissé est obligatoire'];
const c1 = extractCandidatePhrases(d1);
// Les valeurs sont normalisées (accents supprimés par normFragment) : « numéro de récépissé » → « numero de recepisse ».
check(c1.some((c) => c.value === 'numero de recepisse' && c.frequency === 3), '« numero de recepisse » extrait avec fréquence 3 (une fois par détail)');
check(c1[0].value === 'numero de recepisse', 'candidat le plus fréquent en premier');

console.log('=== Extraction pure : stopwords en bordure ===');
const c2 = extractCandidatePhrases(['veuillez ajouter le numéro de récépissé'], 1);
check(c2.length === 1 && c2[0].value === 'numero de recepisse', 'bords stopword retirés → « numero de recepisse » uniquement');

console.log('=== Extraction pure : seuil de fréquence ===');
check(extractCandidatePhrases(['cachet mairie'], 2).length === 0, 'fréquence 1 < seuil 2 → aucun candidat');
check(extractCandidatePhrases(['cachet mairie'], 1).length === 1, 'seuil 1 → « cachet mairie » extrait');

console.log('=== Extraction pure : redondance (le plus long gagne) ===');
const c4 = extractCandidatePhrases(['attestation de non condamnation', 'attestation de non condamnation']);
check(c4.length === 1 && c4[0].value === 'attestation de non condamnation', '« non condamnation » (contenu) retiré au profit du fragment long');

console.log('=== Extraction pure : détail vide / garbage ===');
check(extractCandidatePhrases(['', '   ', '!!!', null as unknown as string], 2).length === 0, 'aucun candidat sur des détails vides');

console.log('=== Extraction pure : frontières de phrase ===');
const c6 = extractCandidatePhrases(['ajouter le numéro de récépissé. il faut le cachet de la mairie'], 1);
check(c6.some((c) => c.value === 'numero de recepisse'), 'fragment de la 1re phrase extrait');
check(c6.some((c) => c.value === 'cachet de la mairie'), 'fragment de la 2e phrase extrait');
check(!c6.some((c) => c.value.includes('il faut')), 'aucun n-gramme ne traverse la frontière de phrase');

// ---------- Fixtures DB ----------
console.log('=== Fixtures : variant + documents + rejets ===');
const variantId = (
  db
    .prepare(
      `INSERT INTO doc_format_variants (document_type_id, country, region, institution_kind, spec, verified, source_url, notes, is_active)
       VALUES (1, 'Cameroun', NULL, 'employeur', '{"required_mentions":[],"attachments":[]}', 1, NULL, 'variant-test-enrichissement', 1)`
    )
    .run().lastInsertRowid
) as number;

const insertDoc = (country: string, variant: number | null): number => {
  db.prepare(
    `INSERT INTO documents (user_id, document_type_id, title, name, status, data, language, country, version, format_variant_id)
     VALUES (1, 1, 'Test enrichissement', 'test', 'delivered', '{}', 'fr', ?, 1, ?)`
  ).run(country, variant);
  return (db.prepare('SELECT last_insert_rowid() as id').get() as { id: number }).id;
};

const insertRejection = (docId: number, variant: number | null, reason: string, details: string): void => {
  db.prepare(
    `INSERT INTO deliveries (document_id, user_id, format_variant_id, accepted, rejection_reason, details, feedback_at)
     VALUES (?, 1, ?, 0, ?, ?, datetime('now'))`
  ).run(docId, variant, reason, details);
};

const docA = insertDoc('Cameroun', variantId);
insertRejection(docA, variantId, 'mentions', 'veuillez ajouter le numéro de récépissé');
insertRejection(docA, variantId, 'mentions', 'il manque le numéro de récépissé');
insertRejection(docA, variantId, 'mentions', 'le numéro de récépissé est obligatoire');
insertRejection(docA, variantId, 'destinataire', 'Monsieur le Directeur des Ressources Humaines');
insertRejection(docA, variantId, 'pieces', 'il manque attestation de non condamnation');
insertRejection(docA, variantId, 'pieces', 'attestation de non condamnation requise');
const docB = insertDoc('Cameroun', variantId);
insertRejection(docB, variantId, 'mentions', 'ajouter le numéro de récépissé');
insertRejection(docB, variantId, 'registre', "veuillez agréer l'expression de ma haute considération");
const docC = insertDoc('Sénégal', null); // contexte SANS variant
insertRejection(docC, null, 'mentions', 'il manque le cachet de la mairie');
insertRejection(docC, null, 'mentions', 'veuillez ajouter le cachet de la mairie');

console.log('=== Agrégation : groupement par variant ===');
const groups = rejectionInsights();
const g1 = groups.find((g) => g.variant_id === variantId);
check(g1 !== undefined, 'groupe du variant présent');
check(g1!.total_rejections === 8, `total rejets variant = 8 (got ${g1!.total_rejections})`);
check(g1!.by_reason.find((r) => r.reason === 'mentions')?.count === 4, 'by_reason : 4 rejets « mentions »');
check(g1!.by_reason.find((r) => r.reason === 'pieces')?.count === 2, 'by_reason : 2 rejets « pieces »');
check(g1!.by_reason.find((r) => r.reason === 'destinataire')?.count === 1, 'by_reason : 1 rejet « destinataire »');
check(g1!.verified === true, 'variant vérifié exposé');
check(g1!.type_name !== null, 'nom du type exposé');
const mentionCand = g1!.candidates.find((c) => c.kind === 'mention' && c.value === 'numero de recepisse');
check(mentionCand !== undefined && mentionCand.frequency === 4, 'candidat mention « numero de recepisse » fréquence 4');
const attachmentCand = g1!.candidates.find((c) => c.kind === 'attachment' && c.value === 'attestation de non condamnation');
check(attachmentCand !== undefined && attachmentCand.frequency === 2, 'candidat pièce « attestation de non condamnation » fréquence 2');
check(g1!.candidates.some((c) => c.kind === 'recipient' && c.value === 'Monsieur le Directeur des Ressources Humaines'), 'candidat destinataire depuis le détail');
check(g1!.candidates.some((c) => c.kind === 'closing' && c.value.includes('haute considération')), 'candidat formule de politesse depuis le détail');
check(g1!.samples.length >= 2, 'échantillons de détails exposés');

console.log('=== Agrégation : rejet sans variant (couverture) ===');
const gNoVariant = groups.find((g) => g.variant_id === null && g.country === 'Sénégal');
check(gNoVariant !== undefined, 'groupe « sans variant » présent (Sénégal)');
check(gNoVariant!.total_rejections === 2, `total rejets sans variant = 2 (got ${gNoVariant!.total_rejections})`);
check(gNoVariant!.institution_kind === null && gNoVariant!.is_active === false, 'contexte sans variant : aucun variant associé');
check(gNoVariant!.candidates.some((c) => c.kind === 'mention' && c.value === 'cachet de la mairie'), 'candidat proposé même sans variant (pour référence)');

console.log('=== Application : mention ===');
const beforeUpdated = (db.prepare('SELECT updated_at FROM doc_format_variants WHERE id = ?').get(variantId) as { updated_at: string }).updated_at;
const applied = applyVariantSuggestion(variantId, 'mention', 'Numéro de récépissé', 1);
check(applied.variant.spec.required_mentions.includes('Numéro de récépissé'), 'mention ajoutée au spec du variant');
check(applied.suggestion.kind === 'mention' && applied.suggestion.applied_by === 1, 'ligne d’audit écrite (kind + admin)');
check(
  (db.prepare('SELECT updated_at FROM doc_format_variants WHERE id = ?').get(variantId) as { updated_at: string }).updated_at >= beforeUpdated,
  'updated_at posé'
);

console.log('=== Application : garde-fous ===');
function errorStatus(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (err) {
    return err instanceof EnrichmentError ? err.status : null;
  }
}
check(
  errorStatus(() => applyVariantSuggestion(variantId, 'mention', 'Numéro de récépissé', 1)) === 409,
  'mention déjà présente → 409'
);
check(errorStatus(() => applyVariantSuggestion(variantId, 'mention', '   ', 1)) === 400, 'valeur vide → 400');
check(errorStatus(() => applyVariantSuggestion(variantId, 'bogus' as EnrichmentKind, 'x', 1)) === 400, 'kind invalide → 400');
check(errorStatus(() => applyVariantSuggestion(999999, 'mention', 'x', 1)) === 404, 'variant inconnu → 404');
check(
  errorStatus(() => applyVariantSuggestion(variantId, 'mention', 'x'.repeat(400), 1)) === 400,
  'valeur trop longue → 400'
);

console.log('=== Application : pièce jointe, destinataire, formule ===');
const appliedAtt = applyVariantSuggestion(variantId, 'attachment', 'Attestation de non condamnation', 1);
check(appliedAtt.variant.spec.attachments.includes('Attestation de non condamnation'), 'pièce jointe ajoutée aux attachments');
const appliedRec = applyVariantSuggestion(variantId, 'recipient', 'Monsieur le Directeur des Ressources Humaines', 1);
check(appliedRec.variant.spec.recipient === 'Monsieur le Directeur des Ressources Humaines', 'destinataire remplacé');
const appliedClose = applyVariantSuggestion(variantId, 'closing', 'Veuillez agréer mes salutations distinguées', 1);
check(appliedClose.variant.spec.closing === 'Veuillez agréer mes salutations distinguées', 'formule de politesse remplacée');

console.log('=== already_applied (dédup spec + audit) ===');
const after = rejectionInsights();
const gAfter = after.find((g) => g.variant_id === variantId)!;
const mentionAfter = gAfter.candidates.find((c) => c.kind === 'mention' && c.value === 'numero de recepisse');
check(mentionAfter !== undefined && mentionAfter.already_applied === true, 'candidat mention marqué already_applied après application');
const attachmentAfter = gAfter.candidates.find((c) => c.kind === 'attachment' && c.value === 'attestation de non condamnation');
check(attachmentAfter !== undefined && attachmentAfter.already_applied === true, 'candidat pièce marqué already_applied après application');
const recipientAfter = gAfter.candidates.find((c) => c.kind === 'recipient');
check(recipientAfter === undefined || recipientAfter.already_applied === true, 'destinataire adopté non re-suggéré (ou marqué appliqué)');
// Le variant est désormais complet : son spec contient les valeurs normalisées.
const finalSpec = (db.prepare('SELECT spec FROM doc_format_variants WHERE id = ?').get(variantId) as { spec: string }).spec;
check(finalSpec.includes('Numéro de récépissé') && finalSpec.includes('Attestation de non condamnation'), 'spec final persiste en base');

console.log('=== Nettoyage ===');
db.prepare('DELETE FROM documents WHERE id IN (?, ?, ?)').run(docA, docB, docC);
db.prepare('DELETE FROM doc_format_variants WHERE id = ?').run(variantId);
check(
  (db.prepare('SELECT COUNT(*) c FROM variant_suggestions WHERE variant_id = ?').get(variantId) as { c: number }).c === 0,
  'suggestions supprimées en cascade avec le variant'
);
check(
  (db.prepare("SELECT COUNT(*) c FROM documents WHERE title = 'Test enrichissement'").get() as { c: number }).c === 0,
  'documents de test supprimés (remises en cascade)'
);

console.log(`\n${pass}/${pass + fail} vérifications de l'enrichissement des variants OK.`);
if (fail > 0) process.exit(1);
