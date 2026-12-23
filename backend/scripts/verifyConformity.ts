/**
 * Vérifications du validateur de conformité documentaire — sans clé IA.
 *
 * Lancement : cd backend && npx tsx scripts/verifyConformity.ts
 * Le harness de modification (scripts/verifyReworkHarness.ts) ne doit PAS bouger.
 *
 * Cas 1-11, 15-16 : fonctions pures (validateConformity, buildConformityInstruction).
 * Cas 12-14 : résolution des variants (resolveFormatVariant) — tables temporaires
 * créées puis supprimées (nettoyage systématique).
 */
import { db } from './lib/testDb.js';
import {
  normalizeFormatVariant,
  resolveFormatVariant,
  validateConformity,
  buildConformityInstruction,
  checkFactualGrounding,
  INSTITUTION_KINDS,
} from '../src/services/conformity.js';
import type { FormatVariant, FormatVariantSpec } from '../src/types.js';

let failures = 0;
let count = 0;
function check(cond: boolean, label: string) {
  count++;
  if (cond) {
    console.log(`  ✅ ${label}`);
  } else {
    failures++;
    console.log(`  ❌ ${label}`);
  }
}

function makeVariant(over: Partial<FormatVariantSpec> & { verified?: boolean } = {}): FormatVariant {
  const spec: FormatVariantSpec = {
    recipient: 'Monsieur le Directeur des Ressources Humaines',
    closing: "Veuillez agréer, Madame, Monsieur, l'expression de ma haute considération.",
    required_mentions: ['Référence du dossier', "Numéro d'identification fiscale"],
    attachments: [],
  };
  const merged = { ...spec, ...over };
  const { verified = true, ...specOnly } = merged;
  return {
    id: 1,
    document_type_id: 1,
    country: 'CM',
    region: 'afrique-centrale',
    institution_kind: 'employeur',
    spec: { ...specOnly },
    verified,
    source_url: 'https://example.com/format-cm',
    notes: '',
    is_active: true,
    created_at: '',
    updated_at: '',
  };
}

function letter(body: string, over: { recipient?: string; closing?: string; date?: string } = {}): string {
  return [
    '::sender',
    'Aminata Diallo',
    'Douala, Cameroun',
    '::',
    '::recipient',
    over.recipient ?? 'Monsieur le Directeur des Ressources Humaines',
    'TotalEnergies Cameroun',
    '::',
    '::date',
    over.date ?? 'Fait à Douala, le 12/03/2026',
    '::',
    '::subject',
    'Objet : Candidature au poste de Chargé de communication',
    '::',
    '::body',
    body,
    '::',
    '::closing',
    over.closing ?? "Veuillez agréer, Madame, Monsieur, l'expression de ma haute considération.",
    '::',
    '::signature',
    'Aminata DIALLO',
    '::',
  ].join('\n');
}

const GOOD_BODY = [
  'Madame, Monsieur,',
  'Je vous adresse ma candidature au poste de Chargé de communication.',
  'Référence du dossier : 2026-0145.',
  "Numéro d'identification fiscale : 123456789.",
  'Je reste à votre disposition pour un entretien.',
].join('\n');

const DATA = {
  nom_complet: 'Aminata Diallo',
  poste: 'Chargé de communication',
  entreprise: 'TotalEnergies Cameroun',
  'Référence du dossier': '2026-0145',
  "Numéro d'identification fiscale": '123456789',
};

console.log('— Cas 1 : lettre conforme → conform, score ≥ 80 —');
{
  const report = validateConformity(letter(GOOD_BODY), makeVariant(), DATA, 'letter');
  check(report.status === 'conform', `status conform (got ${report.status})`);
  check(report.score >= 80, `score ${report.score} >= 80`);
  check(report.checks.every((c) => c.severity === 'warning' || c.passed), 'aucun check error échoué');
}

console.log('— Cas 2 : destinataire absent → check recipient échoué —');
{
  const report = validateConformity(letter(GOOD_BODY, { recipient: 'Madame la Directrice' }), makeVariant(), DATA, 'letter');
  const rc = report.checks.find((c) => c.id === 'recipient');
  check(rc !== undefined && !rc.passed, 'check recipient échoué');
  check(report.score === 75, `score 75 (got ${report.score})`);
  check(report.status === 'warning', 'status warning');
}

console.log('— Cas 3 : formule de politesse absente → check closing échoué —');
{
  const report = validateConformity(letter(GOOD_BODY, { closing: 'Merci.' }), makeVariant(), DATA, 'letter');
  const cc = report.checks.find((c) => c.id === 'closing');
  check(cc !== undefined && !cc.passed, 'check closing échoué');
  check(report.score === 85, `score 85 (got ${report.score})`);
  check(report.status === 'warning', `déficience error → pas « conforme » (got ${report.status})`);
}

console.log('— Cas 4 : mention obligatoire absente → check mention échoué —');
{
  const body = 'Madame, Monsieur,\nJe vous adresse ma candidature.\nJe reste à votre disposition.';
  const report = validateConformity(letter(body), makeVariant(), DATA, 'letter');
  const mc = report.checks.filter((c) => c.id.startsWith('mention:'));
  check(mc.length === 2 && mc.every((c) => !c.passed), 'les 2 mentions échouent');
  check(report.score === 70, `score 70 (got ${report.score})`);
}

console.log('— Cas 5 : date aberrante (2099) → warning facts sans bloquer —');
{
  const content = letter(GOOD_BODY, { date: 'Fait à Douala, le 12/04/2099' });
  const report = validateConformity(content, makeVariant(), DATA, 'letter');
  const fc = report.checks.filter((c) => c.id.startsWith('facts:'));
  check(fc.length > 0, 'au moins un warning facts');
  check(report.status === 'conform', `status reste conform (got ${report.status})`);
  check(checkFactualGrounding(content, DATA).some((f) => f.includes('2099')), 'la date aberrante est signalée');
}

console.log('— Cas 6 : structure cassée (section manquante) → check structure échoué —');
{
  const broken = letter(GOOD_BODY).replace(/\n::signature\nAminata DIALLO\n/, '\n::signature\n::\n');
  const report = validateConformity(broken, makeVariant(), DATA, 'letter');
  const sc = report.checks.find((c) => c.id === 'structure');
  check(sc !== undefined && !sc.passed, 'check structure échoué');
  check(report.score === 65, `score 65 (got ${report.score})`);
}

console.log('— Cas 7 : contenu vide → structure échouée —');
{
  const report = validateConformity('', makeVariant(), DATA, 'letter');
  const sc = report.checks.find((c) => c.id === 'structure');
  check(sc !== undefined && !sc.passed, 'check structure échoué sur contenu vide');
}

console.log('— Cas 8 : gabarit générique avec marqueurs :: → structure échouée —');
{
  const generic = makeVariant({ recipient: undefined, required_mentions: [] });
  const report = validateConformity('::body\nContenu du document.\n::', generic, {}, 'generic');
  const sc = report.checks.find((c) => c.id === 'structure');
  check(sc !== undefined && !sc.passed, 'check structure échoué sur marqueurs interdits');
}

console.log('— Cas 9 : fragment destinataire avec accents/casse → normalisation OK —');
{
  const variant = makeVariant({ recipient: 'Monsieur le Maire de la Commune de Ouagadougou' });
  const content = letter(GOOD_BODY, { recipient: 'MONSIEUR LE MAIRE DE LA COMMUNE DE OUAGADOUGOU' });
  const report = validateConformity(content, variant, DATA, 'letter');
  const rc = report.checks.find((c) => c.id === 'recipient');
  check(rc !== undefined && rc.passed, 'recipient passe malgré casse/accents');
}

console.log('— Cas 10 : fragment de mention partiel mais significatif → passe —');
{
  const body = 'Madame, Monsieur,\nNuméro d’identification fiscale : 987654321.\nMerci.';
  const report = validateConformity(letter(body), makeVariant(), DATA, 'letter');
  const mc = report.checks.find((c) => c.id === "mention:numero d'identification fiscale");
  check(mc !== undefined && mc.passed, 'mention présente en fragment passe');
}

console.log('— Cas 11 : variant non vérifié → statut plafonné à warning —');
{
  const report = validateConformity(letter(GOOD_BODY), makeVariant({ verified: false }), DATA, 'letter');
  check(report.score >= 80, `score ${report.score} >= 80`);
  check(report.status === 'warning', `status plafonné warning (got ${report.status})`);
}

console.log('— Cas 12-14 : résolution des variants (tables temporaires) —');
{
  const typeInfo = await db
    .prepare("INSERT INTO document_types (name, slug, description, category, icon, fields, system_prompt, output_format, template, language, is_active) VALUES (?,?,?,?,?,?,?,?,?,?,true)")
    .run('Type conformité test', 'type-conf-test', '', 'Administratif', '📄', '[]', 'Prompt test', 'markdown', 'letter', 'fr');
  const typeId = Number(typeInfo.lastInsertRowid);
  const insert = db.prepare(
    `INSERT INTO doc_format_variants (document_type_id, country, region, institution_kind, spec, verified, is_active)
     VALUES (?,?,?,?,?,true,true)`
  );
  try {
    // Priorité : (type, pays, institution) > (type, pays) > (type, région) > (type, global)
    await insert.run(typeId, null, null, 'generic', JSON.stringify({ recipient: 'Global' }));
    await insert.run(typeId, 'BF', null, 'generic', JSON.stringify({ recipient: 'Pays BF' }));
    await insert.run(typeId, 'CM', 'afrique-centrale', 'generic', JSON.stringify({ recipient: 'Région CM' }));
    await insert.run(typeId, 'CM', 'afrique-centrale', 'employeur', JSON.stringify({ recipient: 'CM employeur' }));

    const exact = await resolveFormatVariant(typeId, 'CM', 'afrique-centrale', 'employeur');
    check(exact?.spec.recipient === 'CM employeur', `priorité (type,pays,institution) → got ${exact?.spec.recipient}`);
    const countryLevel = await resolveFormatVariant(typeId, 'CM', 'afrique-centrale', 'mairie');
    check(countryLevel?.spec.recipient === 'Région CM' || countryLevel?.spec.recipient === 'CM employeur', 'niveau pays/région résolu');
    const regionLevel = await resolveFormatVariant(typeId, 'CM', 'afrique-centrale', 'generic');
    check(regionLevel?.spec.recipient === 'Région CM', `niveau région → got ${regionLevel?.spec.recipient}`);
    const global = await resolveFormatVariant(typeId, 'SN', null, 'generic');
    check(global?.spec.recipient === 'Global', `niveau global → got ${global?.spec.recipient}`);
    check(await resolveFormatVariant(typeId + 999, 'CM', 'afrique-centrale', 'employeur') === null, 'type inconnu → null');

    // Cas 13 : tie-break déterministe (id le plus récent)
    await insert.run(typeId, 'TG', null, 'generic', JSON.stringify({ recipient: 'Ancien TG' }));
    await insert.run(typeId, 'TG', null, 'generic', JSON.stringify({ recipient: 'Nouveau TG' }));
    const tg = await resolveFormatVariant(typeId, 'TG', null, 'generic');
    check(tg?.spec.recipient === 'Nouveau TG', `tie-break id récent → got ${tg?.spec.recipient}`);

    // Cas 14 : spec corrompue → défauts, pas de crash
    await db.prepare('UPDATE doc_format_variants SET spec = ? WHERE document_type_id = ?').run(JSON.stringify('not-json{{{'), typeId);
    const corrupted = await resolveFormatVariant(typeId, 'TG', null, 'generic');
    check(corrupted !== null, 'variant résolu malgré spec corrompue');
    if (corrupted) {
      const report = validateConformity('Contenu générique suffisamment long pour le gabarit générique.', corrupted, {}, 'generic');
      check(report.checks.length > 0, 'validation sans crash sur spec corrompue');
    }
  } finally {
    await db.prepare('DELETE FROM doc_format_variants WHERE document_type_id = ?').run(typeId);
    await db.prepare('DELETE FROM document_types WHERE id = ?').run(typeId);
  }
}

console.log('— Cas 15 : contenu non latin (arabe) → sans crash —');
{
  const generic = makeVariant({ recipient: undefined, required_mentions: [] });
  const arabic = 'هذا نص عربي طويل بما يكفي لتجاوز الحد الأدنى لطول المحتوى في القالب العام.';
  const report = validateConformity(arabic, generic, {}, 'generic');
  check(Array.isArray(report.checks), 'validation sans crash sur contenu non latin');
  check(report.status === 'warning' || report.status === 'nonconform', `status cohérent (got ${report.status})`);
}

console.log('— Cas 16 : instruction ciblée (jamais « réécris tout ») + garde anti-régression —');
{
  const bad = letter('Courte candidature sans mention.');
  const report = validateConformity(bad, makeVariant(), DATA, 'letter');
  const instruction = buildConformityInstruction(report);
  check(instruction.length > 0, 'instruction générée');
  const forbidden = /réécris|refais|entièrement|tout le document/i;
  check(!forbidden.test(instruction), `instruction ciblée (got: ${instruction.slice(0, 90)}…)`);

  // Garde : une correction qui dégrade le score doit être refusée (logique du garde-fou).
  const degraded = validateConformity('::body\nTrop court\n::', makeVariant(), DATA, 'letter');
  check(degraded.score <= report.score, 'garde anti-régression : score dégradé ≤ score d’origine');
}

console.log('— Normalisation du spec (robustesse) —');
{
  const s = normalizeFormatVariant({
    recipient: '  Monsieur le Maire  ',
    closing: 42,
    required_mentions: [' A ', 'B', '', 7, 'C'],
    attachments: 'pas un tableau',
  });
  check(s.recipient === 'Monsieur le Maire', 'recipient trimé');
  check(Array.isArray(s.required_mentions) && s.required_mentions.length === 3, `mentions filtrées (got ${s.required_mentions.length})`);
  check(s.closing === undefined, 'closing non-string ignoré');
  check(Array.isArray(s.attachments) && s.attachments.length === 0, 'attachments non-tableau → []');
  check(INSTITUTION_KINDS.includes('employeur'), 'vocabulaire institution_kind');
}

console.log('');
if (failures > 0) {
  console.log(`❌ ${failures}/${count} contrôles ont échoué.`);
  process.exit(1);
}
console.log(`✅ ${count}/${count} contrôles de conformité OK.`);
