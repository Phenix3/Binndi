import { db } from '../db.js';
import { parseVariantRow, normalizeFormatVariant, normFragment, type FormatVariantRow } from './conformity.js';
import { isRejectionReason } from './acceptance.js';
import type { EnrichmentKind, FormatVariant, InstitutionKind, RejectionReason, VariantCandidate, VariantEnrichmentGroup, VariantSuggestion } from '../types.js';
import { docFormatVariants, deliveries, documents, documentTypes, users, variantSuggestions } from '../schema.js';
import { eq, and, isNull, isNotNull, desc } from 'drizzle-orm';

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
async function appliedValues(variantId: number): Promise<{ kind: EnrichmentKind; value: string }[]> {
  const rows = await db.select({ kind: variantSuggestions.kind, value: variantSuggestions.value }).from(variantSuggestions).where(eq(variantSuggestions.variant_id, variantId));
  return rows.map((r) => ({ kind: r.kind as EnrichmentKind, value: normFragment(r.value) }));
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
export async function rejectionInsights(limit = 30): Promise<VariantEnrichmentGroup[]> {
  const rows = await db.select({
    variant_id: deliveries.format_variant_id,
    document_type_id: documents.document_type_id,
    type_name: documentTypes.name,
    country: documents.country,
    region: documents.region,
    rejection_reason: deliveries.rejection_reason,
    details: deliveries.details,
    feedback_at: deliveries.feedback_at,
    v_country: docFormatVariants.country,
    v_region: docFormatVariants.region,
    v_institution_kind: docFormatVariants.institution_kind,
    v_verified: docFormatVariants.verified,
    v_is_active: docFormatVariants.is_active,
    v_spec: docFormatVariants.spec,
  })
    .from(deliveries)
    .innerJoin(documents, eq(deliveries.document_id, documents.id))
    .leftJoin(documentTypes, eq(documentTypes.id, documents.document_type_id))
    .leftJoin(docFormatVariants, eq(docFormatVariants.id, deliveries.format_variant_id))
    .where(and(eq(deliveries.accepted, false), isNotNull(deliveries.rejection_reason)))
    .orderBy(desc(deliveries.id)) as unknown as RejectionRow[];

  const groups = new Map<string, GroupAcc>();
  const keyOf = (r: RejectionRow) => (r.variant_id !== null ? `v:${r.variant_id}` : `n:${r.document_type_id}:${r.country ?? ''}`);
  for (const r of rows) {
    if (!isRejectionReason(r.rejection_reason)) continue;
    let g = groups.get(keyOf(r));
    if (!g) {
      let spec: unknown = {};
      try {
        spec = typeof r.v_spec === 'string' ? JSON.parse(r.v_spec) : r.v_spec ?? {};
      } catch {
        /* spec corrompue → défauts */
      }
      g = {
        variant_id: r.variant_id,
        document_type_id: r.document_type_id ?? 0,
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
    const gg = g!;
    gg.by_reason.set(r.rejection_reason, (gg.by_reason.get(r.rejection_reason) ?? 0) + 1);
    if (r.details && r.details.trim()) {
      if (gg.samples.length < 20) gg.samples.push({ details: r.details, feedback_at: String(r.feedback_at) });
      const list = gg.detailsByReason.get(r.rejection_reason) ?? [];
      list.push(r.details);
      gg.detailsByReason.set(r.rejection_reason, list);
    }
  }

  const result: VariantEnrichmentGroup[] = [];
  for (const g of groups.values()) {
    const gg = g!;
    const applied = gg.variant_id !== null ? await appliedValues(gg.variant_id) : [];
    const appliedFor = (kind: EnrichmentKind) => applied.filter((a) => a.kind === kind).map((a) => a.value);
    const existingFor = (kind: EnrichmentKind) => existingSpecValues(gg.spec, kind);
    const candidates: VariantCandidate[] = [];

    const mentionDetails = gg.detailsByReason.get('mentions') ?? [];
    for (const c of extractCandidatePhrases(mentionDetails)) {
      candidates.push(toCandidate('mention', c.value, c.frequency, existingFor('mention'), appliedFor('mention')));
    }
    const attachmentDetails = gg.detailsByReason.get('pieces') ?? [];
    for (const c of extractCandidatePhrases(attachmentDetails)) {
      candidates.push(toCandidate('attachment', c.value, c.frequency, existingFor('attachment'), appliedFor('attachment')));
    }
    const recipientDetails = [...new Set(gg.detailsByReason.get('destinataire') ?? [])];
    for (const d of recipientDetails) {
      const freq = (gg.detailsByReason.get('destinataire') ?? []).filter((x) => x === d).length;
      candidates.push(toCandidate('recipient', d, freq, existingFor('recipient'), appliedFor('recipient')));
    }
    const closingDetails = [...new Set(gg.detailsByReason.get('registre') ?? [])];
    for (const d of closingDetails) {
      const freq = (gg.detailsByReason.get('registre') ?? []).filter((x) => x === d).length;
      candidates.push(toCandidate('closing', d, freq, existingFor('closing'), appliedFor('closing')));
    }
    const by_reason = [...gg.by_reason.entries()]
      .map(([reason, count]) => ({ reason: reason as RejectionReason, count }))
      .sort((a, b) => b.count - a.count);

    result.push({
      variant_id: gg.variant_id,
      document_type_id: gg.document_type_id,
      type_name: gg.type_name,
      country: gg.country,
      region: gg.region,
      institution_kind: gg.institution_kind,
      verified: gg.verified,
      is_active: gg.is_active,
      total_rejections: [...gg.by_reason.values()].reduce((s, c) => s + c, 0),
      by_reason,
      candidates,
      samples: gg.samples,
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
export async function applyVariantSuggestion(variantId: number, kind: EnrichmentKind, value: string, adminId: number): Promise<{ variant: FormatVariant; suggestion: VariantSuggestion }> {
  const row = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, variantId)).limit(1);
  if (!row[0]) throw new EnrichmentError('Variant introuvable.', 404);
  const clean = value.trim();
  if (!clean) throw new EnrichmentError('Valeur vide : rien à appliquer.', 400);
  if (!(kind in KIND_CAPS)) throw new EnrichmentError('Type de suggestion invalide.', 400);
  if (clean.length > KIND_CAPS[kind]) {
    throw new EnrichmentError(`Valeur trop longue (maximum ${KIND_CAPS[kind]} caractères).`, 400);
  }

  let rawSpec: unknown = {};
  try {
    rawSpec = typeof row[0].spec === 'string' ? JSON.parse(row[0].spec) : row[0].spec;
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

  await db.transaction(async (tx) => {
    await tx.update(docFormatVariants).set({ spec: normalizeFormatVariant(spec), updated_at: new Date() }).where(eq(docFormatVariants.id, variantId));
    await tx.insert(variantSuggestions).values({ variant_id: variantId, kind, value: clean, applied_by: adminId });
  });

  const updated = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, variantId)).limit(1);
  const suggestion = await db.select().from(variantSuggestions).where(eq(variantSuggestions.variant_id, variantId)).orderBy(desc(variantSuggestions.id)).limit(1);

  return {
    variant: parseVariantRow(updated[0] as FormatVariantRow),
    suggestion: suggestion[0] as unknown as VariantSuggestion,
  };
}
