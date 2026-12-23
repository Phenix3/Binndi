/**
 * Vérification du harness de modification de documents (services/rework.ts).
 *
 * Contrôle les fonctions pures du harness — parsing de l'enveloppe JSON,
 * refus hors périmètre, validation structurelle du contenu — sans appeler l'IA.
 * Garantit que les garde-fous restent actifs : on ne peut jamais appliquer un
 * contenu mal formé, hors gabarit ou refusé.
 *
 * Usage : npx tsx scripts/verifyReworkHarness.ts
 */
import {
  REWORK_SYSTEM_PROMPT,
  parseReworkResponse,
  validateReworkContent,
  ReworkRefusedError,
} from '../src/services/rework.js';
import { AiError } from '../src/services/ai.js';
import { graceExpiresAt, sanctionStatus } from '../src/services/sanctions.js';
import { buildAdminUserWarnedMail, buildAdminGraceExpiryMail } from '../src/services/mailer.js';

let failed = 0;
let total = 0;

async function check(name: string, fn: () => unknown): Promise<void> {
  total += 1;
  try {
    await fn();
    console.log(`[OK  ] ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`[FAIL] ${name} — ${err instanceof Error ? err.message : String(err)}`);
  }
}

function expectError(fn: () => unknown, kind: new (...args: any[]) => Error, messagePart?: string) {
  try {
    fn();
  } catch (err) {
    if (!(err instanceof kind)) throw new Error(`erreur attendue ${kind.name}, obtenue ${(err as Error)?.constructor?.name}`);
    if (messagePart && !(err as Error).message.includes(messagePart)) {
      throw new Error(`message « ${(err as Error).message} » ne contient pas « ${messagePart} »`);
    }
    return;
  }
  throw new Error('aucune erreur levée');
}

const LETTER_DOC = [
  '::sender',
  'Aminata Diallo, 12 rue de la Paix, Douala, Cameroun',
  '::',
  '::recipient',
  "À l'attention de Madame la Directrice, [Organisation], Yaoundé",
  '::',
  '::date',
  'Fait à Douala, le 14 août 2026',
  '::',
  '::subject',
  'Objet : Demande de congé annuel',
  '::',
  '::body',
  'Je soussignée, Aminata Diallo, ai l’honneur de vous adresser la présente demande.',
  '::',
  '::closing',
  'Je vous prie d’agréer, Madame, Monsieur, l’expression de ma haute considération.',
  '::',
  '::signature',
  'Aminata Diallo',
  '::',
].join('\n');

const GENERIC_DOC = [
  '# Attestation',
  '',
  'Je soussignée, Aminata Diallo, atteste avoir travaillé chez TotalEnergies.',
  '',
  'Fait à Douala, le 14 août 2026.',
].join('\n');

// ---- Parsing de l'enveloppe JSON -------------------------------------------------

await check('accepte une réponse JSON valide', () => {
  const r = parseReworkResponse('{"accepted": true, "reason": "", "content": "::sender\\nA\\n::\\n::body\\nB\\n::"}');
  if (!r.accepted || !r.content.includes('::body')) throw new Error('contenu non restitué');
});

await check('tolère les blocs de code autour du JSON', () => {
  const r = parseReworkResponse('```json\n{"accepted": true, "content": "x"}\n```');
  if (!r.accepted) throw new Error('refus inattendu');
});

await check('refuse une demande hors périmètre (accepted=false + reason)', () => {
  const r = parseReworkResponse('{"accepted": false, "reason": "Demande sans rapport avec le document.", "content": ""}');
  if (r.accepted) throw new Error('acceptation inattendue');
  if (!r.reason.includes('sans rapport')) throw new Error('reason non restituée');
});

await check('rejette le JSON mal formé', () => {
  expectError(() => parseReworkResponse('ceci n’est pas du JSON'), AiError);
});

await check('rejette une réponse sans champ accepted', () => {
  expectError(() => parseReworkResponse('{"content": "x"}'), AiError, 'accepted');
});

await check('rejette une réponse acceptée sans contenu', () => {
  expectError(() => parseReworkResponse('{"accepted": true, "content": ""}'), AiError, 'content');
});

await check('rejette une réponse refusée sans reason', () => {
  expectError(() => parseReworkResponse('{"accepted": false}'), AiError, 'reason');
});

// ---- Validation structurelle -----------------------------------------------------

await check('valide un document lettre complet', () => {
  const err = validateReworkContent(LETTER_DOC, 'letter');
  if (err) throw new Error(err);
});

await check('rejette une lettre sans section subject', () => {
  const broken = LETTER_DOC.replace(/::subject\n[\s\S]*?\n::\n/, '');
  expectError(() => {
    const err = validateReworkContent(broken, 'letter');
    if (err) throw new Error(err);
  }, Error, 'subject');
});

await check('rejette une lettre avec texte hors sections', () => {
  const noisy = `${LETTER_DOC}\nVoici votre document modifié.`;
  expectError(() => {
    const err = validateReworkContent(noisy, 'letter');
    if (err) throw new Error(err);
  }, Error, 'hors des sections');
});

await check('valide un document générique sans marqueurs', () => {
  const err = validateReworkContent(GENERIC_DOC, 'generic');
  if (err) throw new Error(err);
});

await check('rejette un document générique avec marqueurs de sections', () => {
  expectError(() => {
    const err = validateReworkContent('::body\nContenu\n::', 'generic');
    if (err) throw new Error(err);
  }, Error, 'marqueurs');
});

await check('rejette un contenu accepté trop court (document tronqué)', () => {
  expectError(() => {
    const err = validateReworkContent('court', 'generic');
    if (err) throw new Error(err);
  }, Error, 'trop court');
});

// ---- Verrouillage du prompt ------------------------------------------------------

await check('le prompt système est une constante verrouillée', () => {
  if (!REWORK_SYSTEM_PROMPT.includes('accepted')) throw new Error('enveloppe JSON absente du prompt');
  if (!REWORK_SYSTEM_PROMPT.includes('refuser')) throw new Error('règle de refus absente du prompt');
  if (!REWORK_SYSTEM_PROMPT.includes('::sender')) throw new Error('contrainte de structure absente du prompt');
});

// ReworkRefusedError exposé pour la route (statut 400 + modèle pour l'audit)
await check('ReworkRefusedError porte le statut 400', () => {
  const e = new ReworkRefusedError('test');
  if (e.status !== 400) throw new Error(`statut ${e.status}`);
});

await check('ReworkRefusedError conserve le modèle IA pour l\'audit', () => {
  const e = new ReworkRefusedError('test', 'gpt-4o-mini');
  if (e.model !== 'gpt-4o-mini') throw new Error('modèle non propagé');
  const empty = new ReworkRefusedError('test');
  if (empty.model !== null) throw new Error('modèle par défaut non null');
});

// ---- Délai de grâce : expiration temporelle + statut intermédiaire « Averti » ----

await check('graceExpiresAt calcule l\'expiration (avertissement + jours)', () => {
  const exp = graceExpiresAt(new Date('2026-08-01T10:00:00Z'), 7);
  if (exp !== '2026-08-08T10:00:00.000Z') throw new Error(`expiration inattendue : ${exp}`);
});

await check('graceExpiresAt renvoie null sans avertissement', () => {
  if (graceExpiresAt(null, 7) !== null) throw new Error('non null');
});

await check('graceExpiresAt renvoie null si délai illimité (0 jour)', () => {
  if (graceExpiresAt(new Date('2026-08-01T10:00:00Z'), 0) !== null) throw new Error('non null');
});

await check('sanctionStatus distingue bloqué / averti / actif', () => {
  const future = new Date(Date.now() + 6 * 86400000);
  const past = new Date(Date.now() - 10 * 86400000);
  if (sanctionStatus({ is_active: 0, rework_warned_at: null }, 7) !== 'blocked') throw new Error('bloqué non détecté');
  if (sanctionStatus({ is_active: 1, rework_warned_at: future }, 7) !== 'warned') throw new Error('averti non détecté');
  if (sanctionStatus({ is_active: 1, rework_warned_at: past }, 7) !== 'active') throw new Error('avertissement expiré non traité');
  if (sanctionStatus({ is_active: 1, rework_warned_at: null }, 7) !== 'active') throw new Error('actif non détecté');
});

// ---- Alertes administrateurs (notifications in-app + e-mail) ----

await check('e-mail admin « Averti » : contenu et destinataire', () => {
  const mail = buildAdminUserWarnedMail({
    siteName: 'Binndi',
    userName: 'Jean Test',
    userEmail: 'jean@test.com',
    refusals: 5,
    remainingRefusals: 2,
    graceExpiresAt: '2026-08-22T10:00:00.000Z',
  });
  if (!mail.subject.includes('Averti')) throw new Error('sujet sans statut Averti');
  if (!mail.text.includes('jean@test.com')) throw new Error('e-mail utilisateur absent');
  if (!mail.text.includes('2 nouvelles demandes')) throw new Error('nombre de refus restants absent');
  if (!mail.text.includes('22 août 2026')) throw new Error('date d\'expiration absente');
});

await check('e-mail admin « délai de grâce expirant » : date et jours restants', () => {
  const mail = buildAdminGraceExpiryMail({
    siteName: 'Binndi',
    userName: 'Jean Test',
    userEmail: 'jean@test.com',
    graceExpiresAt: '2026-08-22T10:00:00.000Z',
    daysLeft: 2,
  });
  if (!mail.subject.includes('expire bientôt')) throw new Error('sujet inattendu');
  if (!mail.text.includes('22 août 2026')) throw new Error('date d\'expiration absente');
  if (!mail.text.includes('dans 2 j')) throw new Error('jours restants absents');
});

await check('e-mail admin « Averti » : singularité (1 refus restant)', () => {
  const mail = buildAdminUserWarnedMail({
    siteName: 'Binndi',
    userName: 'Jean Test',
    userEmail: 'jean@test.com',
    refusals: 5,
    remainingRefusals: 1,
    graceExpiresAt: null,
  });
  if (!mail.text.includes('prochaine demande')) throw new Error('singulier non géré');
  if (!mail.text.includes('sans expiration')) throw new Error('délai illimité non mentionné');
});

console.log(`\n${total - failed}/${total} vérifications du harness OK.`);
if (failed > 0) process.exit(1);
