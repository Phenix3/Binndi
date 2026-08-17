import { db } from '../db.js';
import { parseVariantRow, normalizeFormatVariant, normFragment, type FormatVariantRow } from './conformity.js';
import { isRejectionReason } from './acceptance.js';
import type { EnrichmentKind, FormatVariant, InstitutionKind, RejectionReason, VariantCandidate, VariantEnrichmentGroup, VariantSuggestion } from '../types.js';

/**
 * Enrichissement semi-automatique des variants depuis les rejets (B4, phase 3) — VERROUILLÉ.
 *
 * Le signal vient de `deliveries` (B4) : les rejets (`accepted = 0`) avec motif fermé et
 * détail libre. Ce service les agrège par variant (ou par contexte sans variant) et propose
 * des candidats de spec via une extraction PURE (n-grammes + stopwords + seuil de fréquence,
 * sans IA, déterministe et testable).
 *
 * RÈGLES :
 * - l'écriture dans `doc_format_variants` est TOUJOURS une décision d'admin (`applyVariantSuggestion`) ;
 * - chaque application est tracée dans `variant_suggestions` (audit : qui, quoi, quand) ;
 * - la déduplication (spec courant + audit) est normalisée — un candidat déjà présent est marqué
 *   `already_applied` et son application renvoie 409 ;
 * - les contextes sans variant sont groupés par (type × pays) : signal de couverture B1+B2.
 */

// ---------- Extraction pure (RÈGLES, code verrouillé) ----------

/** Mots de liaison / verbes de wrapping (fr + en) : jamais en bordure d'un candidat. */
const STOPWORDS = new Set([
  // français — déterminants, pronoms, prépositions, conjonctions, auxiliaires
  'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'au', 'aux', 'a', 'à', 'et', 'ou', 'mais',
  'donc', 'or', 'ni', 'car', 'que', 'qui', 'quoi', 'dont', 'est', 'sont', 'était', 'etait',
  'être', 'etre', 'pas', 'ne', 'se', 'ce', 'cet', 'cette', 'ces', 'mon', 'ma', 'mes', 'ton',
  'ta', 'tes', 'son', 'sa', 'ses', 'notre', 'votre', 'leur', 'leurs', 'moi', 'toi', 'lui',
  'elle', 'nous', 'vous', 'ils', 'elles', 'en', 'dans', 'sur', 'sous', 'pour', 'par', 'avec',
  'sans', 'chez', 'vers', 'entre', 'plus', 'moins', 'très', 'tres', 'bien', 'aussi', 'tout',
  'tous', 'toute', 'toutes', 'comme', 'si', 'y', 'je', 'j', 'il', 'on', 'aurait', 'serait',
  'doit', 'doivent', 'dois', 'faut', 'faudrait', 'manque', 'manquent', 'ajouter', 'ajoutez',
  'préciser', 'preciser', 'précisez', 'precisez', 'indiquer', 'indiquez', 'veuillez', 'merci',
  'souhaite', 'souhaitons', 'souhaiterais', 'aimerais', 'voulais', 'voudrais', 'besoin',
  // anglais
  'the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'for', 'with', 'on', 'at', 'by',
  'from', 'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that', 'these',
  'those', 'i', 'you', 'he', 'she', 'we', 'they', 'my', 'your', 'his', 'her', 'our', 'their',
  'not', 'no', 'as', 'if', 'so', 'very', 'please',
]);

const PHRASE_MIN_LEN = 4;
const PHRASE_MAX_LEN = 160;

/**
 * Extrait des candidats (n-grammes 2–4) depuis des détails de rejet. PURE.
 * Règles : comptage UNE fois par détail (D3), les n-grammes ne traversent pas les frontières
 * de phrase (D4), bords jamais stopword (D2), fréquence ≥ minFrequency, et un fragment contenu
 * dans un candidat plus long conservé est retiré (D6). Tri : fréquence, puis longueur.
 */
export function extractCandidatePhrases(details: string[], minFrequency = 2, maxResults = 8): { value: string; frequency: number }[] {
  const counts = new Map<string, number>();
  for (const raw of details) {
    const text = normFragment(raw ?? '');
    if (!text) continue;
    const seen = new Set<string>();
    for (const sentence of text.split(/[.!?;]+/)) {
      const tokens = sentence.split(/[^a-z0-9]+/).filter(Boolean);
      if (tokens.length < 2) continue;
      for (let len = 2; len <= 4 && len <= tokens.length; len++) {
        for (let i = 0; i + len <= tokens.length; i++) {
          const gram = tokens.slice(i, i + len);
          if (STOPWORDS.has(gram[0]) || STOPWORDS.has(gram[gram.length - 1])) continue;
          const phrase = gram.join(' ');
          if (phrase.length < PHRASE_MIN_LEN || phrase.length > PHRASE_MAX_LEN) continue;
          seen.add(phrase);
        }
      }
    }
    for (const p of seen) counts.set(p, (counts.get(p) ?? 0) + 1);
  }

  const ranked = [...counts.entries()]
    .filter(([, f]) => f >= minFrequency)
    .map(([value, frequency]) => ({ value, frequency }))
    .sort((a, b) => b.frequency - a.frequency || b.value.length - a.value.length);

  const result: { value: string; frequency: number }[] = [];
  for (const c of ranked) {
    // Redondance : un fragment contenu dans un candidat déjà conservé n'apporte rien.
    if (result.some((r) => normFragment(r.value).includes(normFragment(c.value)))) continue;
    result.push(c);
    if (result.length >= maxResults) break;
  }
  return result;
}

// ---------- Agrégation (DONNÉE) ----------

export class EnrichmentError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface RejectionRow {
  variant_id: number | null;
  document_type_id: number;
  type_name: string | null;
  country: string | null;
  region: string | null;
  rejection_reason: string;
  details: string | null;
  feedback_at: string;
  v_country: string | null;
  v_region: string | null;
  v_institution_kind: string | null;
  v_verified: number | null;
  v_is_active: number | null;
  v_spec: string | null;
}

interface GroupAcc {
  variant_id: number | null;
  document_type_id: number;
  type_name: string | null;
  country: string | null;
  region: string | null;
  institution_kind: InstitutionKind | null;
  verified: boolean;
  is_active: boolean;
  spec: unknown;
  by_reason: Map<string, number>;
  samples: { details: string; feedback_at: string }[];
  detailsByReason: Map<string, string[]>;
}

/** Valeurs normalisées déjà présentes dans le spec courant d'un variant. */
function existingSpecValues(spec: unknown, kind: EnrichmentKind): string[] {
  const s = spec && typeof spec === 'object' ? (spec as Record<string, unknown>) : {};
  if (kind === 'mention') {
    return Array.isArray(s.required_mentions) ? s.required_mentions.filter((v): v is string => typeof v === 'string').map(normFragment) : [];
  }
  if (kind === 'attachment') {
    return Array.isArray(s.attachments) ? s.attachments.filter((v): v is string => typeof v === 'string').map(normFragment) : [];
  }
  if (kind === 'recipient') {
    return typeof s.recipient === 'string' && s.recipient.trim() ? [normFragment(s.recipient)] : [];
  }
  return typeof s.closing === 'string' && s.closing.trim() ? [normFragment(s.closing)] : [];
}

/** Valeurs normalisées déjà appliquées à ce variant (audit `variant_suggestions`). */
function appliedValues(variantId: number): { kind: EnrichmentKind; value: string }[] {
  return (
    db
      .prepare('SELECT kind, value FROM variant_suggestions WHERE variant_id = ?')
      .all(variantId) as { kind: string; value: string }[]
  ).map((r) => ({ kind: r.kind as EnrichmentKind, value: normFragment(r.value) }));
}

function toCandidate(kind: EnrichmentKind, value: string, frequency: number, existing: string[], applied: string[]): VariantCandidate {
  const n = normFragment(value);
  const already_applied = n.length > 0 && (existing.some((e) => e.includes(n)) || applied.includes(n));
  return { kind, value, frequency, already_applied };
}

/**
 * Agrège les rejets (B4) par variant — et par (type × pays) pour les rejets sans variant —
 * et produit les candidats de spec. Les candidats sont dérivés des détails :
 * `mentions` → mention, `pieces` → pièce jointe (n-grammes) ; `destinataire` → destinataire,
 * `registre` → formule de politesse (détail complet, distinct).
 */
export function rejectionInsights(limit = 30): VariantEnrichmentGroup[] {
  const rows = db
    .prepare(
      `SELECT dv.format_variant_id as variant_id, d.document_type_id, dt.name as type_name, d.country, d.region,
              dv.rejection_reason, dv.details, dv.feedback_at,
              v.country as v_country, v.region as v_region, v.institution_kind as v_institution_kind,
              v.verified as v_verified, v.is_active as v_is_active, v.spec as v_spec
       FROM deliveries dv
       JOIN documents d ON d.id = dv.document_id
       LEFT JOIN document_types dt ON dt.id = d.document_type_id
       LEFT JOIN doc_format_variants v ON v.id = dv.format_variant_id
       WHERE dv.accepted = 0 AND dv.rejection_reason IS NOT NULL
       ORDER BY dv.id DESC`
    )
    .all() as unknown as RejectionRow[];

  const groups = new Map<string, GroupAcc>();
  const keyOf = (r: RejectionRow) => (r.variant_id !== null ? `v:${r.variant_id}` : `n:${r.document_type_id}:${r.country ?? ''}`);
  for (const r of rows) {
    if (!isRejectionReason(r.rejection_reason)) continue;
    let g = groups.get(keyOf(r));
    if (!g) {
      let spec: unknown = {};
      try {
        spec = r.v_spec ? JSON.parse(r.v_spec) : {};
      } catch {
        /* spec corrompue → défauts */
      }
      g = {
        variant_id: r.variant_id,
        document_type_id: r.document_type_id,
        type_name: r.type_name,
        country: r.variant_id !== null ? r.v_country : r.country,
        region: r.variant_id !== null ? r.v_region : r.region,
        institution_kind: r.v_institution_kind ? (r.v_institution_kind as InstitutionKind) : null,
        verified: r.variant_id !== null && Boolean(r.v_verified),
        is_active: r.variant_id !== null ? Boolean(r.v_is_active) : false,
        spec,
        by_reason: new Map(),
        samples: [],
        detailsByReason: new Map(),
      };
      groups.set(keyOf(r), g);
    }
    g.by_reason.set(r.rejection_reason, (g.by_reason.get(r.rejection_reason) ?? 0) + 1);
    if (r.details && r.details.trim()) {
      if (g.samples.length < 20) g.samples.push({ details: r.details, feedback_at: r.feedback_at });
      const list = g.detailsByReason.get(r.rejection_reason) ?? [];
      list.push(r.details);
      g.detailsByReason.set(r.rejection_reason, list);
    }
  }

  const result: VariantEnrichmentGroup[] = [];
  for (const g of groups.values()) {
    const applied = g.variant_id !== null ? appliedValues(g.variant_id) : [];
    const appliedFor = (kind: EnrichmentKind) => applied.filter((a) => a.kind === kind).map((a) => a.value);
    const existingFor = (kind: EnrichmentKind) => existingSpecValues(g.spec, kind);
    const candidates: VariantCandidate[] = [];

    const mentionDetails = g.detailsByReason.get('mentions') ?? [];
    for (const c of extractCandidatePhrases(mentionDetails)) {
      candidates.push(toCandidate('mention', c.value, c.frequency, existingFor('mention'), appliedFor('mention')));
    }
    const attachmentDetails = g.detailsByReason.get('pieces') ?? [];
    for (const c of extractCandidatePhrases(attachmentDetails)) {
      candidates.push(toCandidate('attachment', c.value, c.frequency, existingFor('attachment'), appliedFor('attachment')));
    }
    // Destinataire / formule : le détail complet est la valeur candidate (l'admin relit avant d'adopter).
    const recipientDetails = [...new Set(g.detailsByReason.get('destinataire') ?? [])];
    for (const d of recipientDetails) {
      const freq = (g.detailsByReason.get('destinataire') ?? []).filter((x) => x === d).length;
      candidates.push(toCandidate('recipient', d, freq, existingFor('recipient'), appliedFor('recipient')));
    }
    const closingDetails = [...new Set(g.detailsByReason.get('registre') ?? [])];
    for (const d of closingDetails) {
      const freq = (g.detailsByReason.get('registre') ?? []).filter((x) => x === d).length;
      candidates.push(toCandidate('closing', d, freq, existingFor('closing'), appliedFor('closing')));
    }
    const by_reason = [...g.by_reason.entries()]
      .map(([reason, count]) => ({ reason: reason as RejectionReason, count }))
      .sort((a, b) => b.count - a.count);

    result.push({
      variant_id: g.variant_id,
      document_type_id: g.document_type_id,
      type_name: g.type_name,
      country: g.country,
      region: g.region,
      institution_kind: g.institution_kind,
      verified: g.verified,
      is_active: g.is_active,
      total_rejections: [...g.by_reason.values()].reduce((s, c) => s + c, 0),
      by_reason,
      candidates,
      samples: g.samples,
    });
  }

  result.sort((a, b) => b.total_rejections - a.total_rejections);
  return result.slice(0, limit);
}

// ---------- Écriture (validation admin obligatoire) ----------

const KIND_CAPS: Record<EnrichmentKind, number> = { mention: 300, attachment: 300, recipient: 500, closing: 1000 };
const LIST_MAX = 20;

/**
 * Applique une suggestion validée par un admin au variant : mention/pièce ajoutées à la liste
 * (dédup normalisée, 409 si déjà présente), destinataire/formule remplacés. Trace l'application
 * dans `variant_suggestions` (audit). Aucun appel automatique — uniquement via l'endpoint admin.
 */
export function applyVariantSuggestion(variantId: number, kind: EnrichmentKind, value: string, adminId: number): { variant: FormatVariant; suggestion: VariantSuggestion } {
  const row = db.prepare('SELECT * FROM doc_format_variants WHERE id = ?').get(variantId) as FormatVariantRow | undefined;
  if (!row) throw new EnrichmentError('Variant introuvable.', 404);
  const clean = value.trim();
  if (!clean) throw new EnrichmentError('Valeur vide : rien à appliquer.', 400);
  if (!(kind in KIND_CAPS)) throw new EnrichmentError('Type de suggestion invalide.', 400);
  if (clean.length > KIND_CAPS[kind]) {
    throw new EnrichmentError(`Valeur trop longue (maximum ${KIND_CAPS[kind]} caractères).`, 400);
  }

  let rawSpec: unknown = {};
  try {
    rawSpec = JSON.parse(row.spec || '{}');
  } catch {
    /* spec corrompue → défauts via normalizeFormatVariant */
  }
  const spec = normalizeFormatVariant(rawSpec);
  if (kind === 'mention' || kind === 'attachment') {
    const list = kind === 'mention' ? spec.required_mentions : spec.attachments;
    const n = normFragment(clean);
    if (list.some((m) => normFragment(m) === n)) {
      throw new EnrichmentError(kind === 'mention' ? 'Cette mention est déjà dans le variant.' : 'Cette pièce jointe est déjà dans le variant.', 409);
    }
    if (list.length >= LIST_MAX) {
      throw new EnrichmentError(`Limite de ${LIST_MAX} éléments atteinte pour ce variant.`, 400);
    }
    if (kind === 'mention') spec.required_mentions = [...list, clean];
    else spec.attachments = [...list, clean];
  } else if (kind === 'recipient') {
    spec.recipient = clean;
  } else {
    spec.closing = clean;
  }

  const run = db.transaction(() => {
    db.prepare(`UPDATE doc_format_variants SET spec = ?, updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(normalizeFormatVariant(spec)), variantId);
    const info = db.prepare('INSERT INTO variant_suggestions (variant_id, kind, value, applied_by) VALUES (?,?,?,?)').run(variantId, kind, clean, adminId);
    return Number(info.lastInsertRowid);
  });
  const suggestionId = run();

  const updated = db.prepare('SELECT * FROM doc_format_variants WHERE id = ?').get(variantId) as FormatVariantRow;
  return {
    variant: parseVariantRow(updated),
    suggestion: db.prepare('SELECT * FROM variant_suggestions WHERE id = ?').get(suggestionId) as VariantSuggestion,
  };
}

