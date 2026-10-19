import { db } from '../db.js';
import type { AcceptanceGroup, AcceptanceStats, Delivery, DeliveryFeedbackInput, RejectionReason } from '../types.js';
import { REJECTION_REASONS } from '../types.js';
import { getCountry } from '../data/countries.js';
import { getSetting } from './settings.js';
import { buildAcceptanceReminderMail, sendMail } from './mailer.js';
import { createChildLogger } from './logger.js';
import { documents, deliveries, users, documentTypes, docFormatVariants } from '../schema.js';
import { eq, and, or, desc, gte, lte, isNotNull, isNull, sql } from 'drizzle-orm';

const log = createChildLogger('acceptance');

/**
 * Boucle d'acceptation (B4) — VERROUILLÉE (même philosophie que le harness).
 *
 * Chaque remise effective d'un document (délivrance OU renouvellement — chaque période
 * de validité est une remise) crée une ligne `deliveries`. Le verdict post-livraison
 * (accepted + motif fermé) alimente le KPI « documents acceptés / documents générés ».
 *
 * RÈGLES :
 * - les motifs de rejet sont des catégories FERMÉES dans le code ;
 * - `acceptance_rate` = acceptés / verdicts renseignés (jamais / total remises) ;
 * - un feedback ne crée JAMAIS de remise (409 si aucune) ;
 * - le verdict est réversible tant que le document n'est pas archivé (nouveau verdict
 *   remplace le précédent sur la même remise) ;
 * - le sondage n'interfère jamais avec le cycle de vie (aucun changement de statut).
 */

export function isRejectionReason(v: unknown): v is RejectionReason {
  return typeof v === 'string' && (REJECTION_REASONS as readonly string[]).includes(v);
}

/** Clé de libellé trDb pour un motif de rejet (préfixe `rej:`). */
export function rejectionReasonLabel(reason: RejectionReason): string {
  return `rej:${reason}`;
}

async function loadDocRow(docId: number): Promise<{ id: number; user_id: number; status: string; format_variant_id: number | null } | undefined> {
  const row = await db.select({ id: documents.id, user_id: documents.user_id, status: documents.status, format_variant_id: documents.format_variant_id }).from(documents).where(eq(documents.id, docId)).limit(1);
  return row[0] as { id: number; user_id: number; status: string; format_variant_id: number | null } | undefined;
}

function parseDeliveryRow(row: unknown): Delivery {
  const r = row as Record<string, unknown>;
  return {
    id: Number(r.id),
    document_id: Number(r.document_id),
    user_id: Number(r.user_id),
    format_variant_id: r.format_variant_id === null || r.format_variant_id === undefined ? null : Number(r.format_variant_id),
    accepted: r.accepted === null || r.accepted === undefined ? null : Boolean(r.accepted),
    rejection_reason: isRejectionReason(r.rejection_reason) ? r.rejection_reason : null,
    details: r.details === null || r.details === undefined ? null : String(r.details),
    feedback_at: r.feedback_at === null || r.feedback_at === undefined ? null : String(r.feedback_at),
    created_at: String(r.created_at),
  };
}

/**
 * Enregistre une remise effective : délivrance (`/deliver`) et renouvellement
 * (génération d'un document delivered/renewed). Une ligne par période de validité.
 * Fail-open : toute erreur est journalisée et ne bloque pas le cycle de vie.
 */
export async function createDelivery(docId: number): Promise<void> {
  try {
    const doc = await loadDocRow(docId);
    if (!doc) {
      log.debug({ docId }, 'delivery-skipped : document introuvable.');
      return;
    }
    await db.insert(deliveries).values({ document_id: docId, user_id: doc.user_id, format_variant_id: doc.format_variant_id ?? null });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error({ docId, err: message.slice(0, 200) }, 'delivery-failed.');
  }
}

/** Dernière remise d'un document (tie-break déterministe : id maximal). */
export async function latestDelivery(docId: number): Promise<Delivery | null> {
  const row = await db.select().from(deliveries).where(eq(deliveries.document_id, docId)).orderBy(desc(deliveries.id)).limit(1);
  return row[0] ? parseDeliveryRow(row[0]) : null;
}

/**
 * Pose (ou remplace) le verdict post-livraison sur la dernière remise d'un document.
 * Garde-fous : appartenance, statut delivered/renewed, remise existante, motif requis
 * si refus. Aucune création de remise, aucun changement de statut.
 */
export async function recordFeedback(docId: number, userId: number, input: DeliveryFeedbackInput): Promise<Delivery> {
  const doc = await loadDocRow(docId);
  if (!doc || doc.user_id !== userId) {
    throw new FeedbackError('Document introuvable', 404);
  }
  if (doc.status !== 'delivered' && doc.status !== 'renewed') {
    throw new FeedbackError('Le document doit être délivré ou renouvelé pour renseigner le verdict.', 409);
  }
  const delivery = await latestDelivery(docId);
  if (!delivery) {
    throw new FeedbackError('Aucune remise enregistrée pour ce document.', 409);
  }
  if (!input.accepted && !input.rejection_reason) {
    throw new FeedbackError('Précisez le motif du refus.', 400);
  }
  if (input.rejection_reason && !isRejectionReason(input.rejection_reason)) {
    throw new FeedbackError('Motif de refus invalide.', 400);
  }
  const details = input.details ? input.details.trim().slice(0, 500) || null : null;
  const reason = input.accepted ? null : (input.rejection_reason ?? null);
  await db.update(deliveries)
    .set({ accepted: input.accepted, rejection_reason: reason, details, feedback_at: new Date() })
    .where(eq(deliveries.id, delivery.id));
  return (await latestDelivery(docId)) as Delivery;
}

export class FeedbackError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// ---------- Agrégations admin ----------

interface CountRow {
  key: string;
  label: string;
  total: number;
  answered: number;
  accepted: number;
}

function toGroup(row: CountRow): AcceptanceGroup {
  return {
    key: row.key,
    label: row.label,
    total: row.total,
    answered: row.answered,
    accepted: row.accepted,
    rejected: row.answered - row.accepted,
    acceptance_rate: row.answered > 0 ? Math.round((row.accepted / row.answered) * 100) : 0,
  };
}

/** Taux = acceptés / verdicts renseignés (D6). */
export async function acceptanceStats(): Promise<AcceptanceStats> {
  const overall = await db.select({
    total: sql<number>`COUNT(*)`.mapWith(Number),
    answered: sql<number>`COALESCE(SUM(CASE WHEN accepted IS NOT NULL THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    accepted: sql<number>`COALESCE(SUM(CASE WHEN accepted = true THEN 1 ELSE 0 END), 0)`.mapWith(Number),
  }).from(deliveries);

  const total = overall[0]?.total ?? 0;
  const answered = overall[0]?.answered ?? 0;
  const accepted = overall[0]?.accepted ?? 0;

  const byTypeRows = await db.select({
    label: documentTypes.name,
    total: sql<number>`COUNT(*)`.mapWith(Number),
    answered: sql<number>`COALESCE(SUM(CASE WHEN deliveries.accepted IS NOT NULL THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    accepted: sql<number>`COALESCE(SUM(CASE WHEN deliveries.accepted = true THEN 1 ELSE 0 END), 0)`.mapWith(Number),
  })
    .from(deliveries)
    .innerJoin(documents, eq(deliveries.document_id, documents.id))
    .innerJoin(documentTypes, eq(documents.document_type_id, documentTypes.id))
    .groupBy(documentTypes.id, documentTypes.name)
    .orderBy(desc(sql<number>`COUNT(*)`))
    .limit(15);

  const byType = byTypeRows.map((r) => toGroup({ ...r, key: r.label }));

  const byCountryRows = await db.select({
    label: sql<string>`COALESCE(${documents.country}, '—')`.mapWith(String),
    total: sql<number>`COUNT(*)`.mapWith(Number),
    answered: sql<number>`COALESCE(SUM(CASE WHEN deliveries.accepted IS NOT NULL THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    accepted: sql<number>`COALESCE(SUM(CASE WHEN deliveries.accepted = true THEN 1 ELSE 0 END), 0)`.mapWith(Number),
  })
    .from(deliveries)
    .innerJoin(documents, eq(deliveries.document_id, documents.id))
    .groupBy(documents.country)
    .orderBy(desc(sql<number>`COUNT(*)`))
    .limit(15);

  const byCountry = byCountryRows.map((r) => toGroup({ ...r, key: r.label }));

  const byVariantRows = await db.select({
    vid: sql<number>`COALESCE(deliveries.format_variant_id, 0)`.mapWith(Number),
    total: sql<number>`COUNT(*)`.mapWith(Number),
    answered: sql<number>`COALESCE(SUM(CASE WHEN deliveries.accepted IS NOT NULL THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    accepted: sql<number>`COALESCE(SUM(CASE WHEN deliveries.accepted = true THEN 1 ELSE 0 END), 0)`.mapWith(Number),
  })
    .from(deliveries)
    .groupBy(deliveries.format_variant_id)
    .orderBy(desc(sql<number>`COUNT(*)`))
    .limit(15);

  const byVariant = await Promise.all(byVariantRows.map(async (r) => {
    const label =
      r.vid === 0
        ? 'Sans variant'
        : await (async () => {
            const row = await db.select({ country: docFormatVariants.country, institution_kind: docFormatVariants.institution_kind }).from(docFormatVariants).where(eq(docFormatVariants.id, r.vid)).limit(1);
            if (!row[0]) return `Variant #${r.vid}`;
            const country = row[0].country ? getCountry(row[0].country)?.name ?? row[0].country : 'Tous pays';
            return `${country} · ${row[0].institution_kind}`;
          })()
    return toGroup({ key: String(r.vid), label, total: r.total, answered: r.answered, accepted: r.accepted });
  }));

  const reasonsRows = await db.select({
    reason: deliveries.rejection_reason,
    count: sql<number>`COUNT(*)`.mapWith(Number),
  })
    .from(deliveries)
    .where(and(eq(deliveries.accepted, false), isNotNull(deliveries.rejection_reason)))
    .groupBy(deliveries.rejection_reason)
    .orderBy(desc(sql<number>`COUNT(*)`));

  const reasons = reasonsRows.map((r) => ({ reason: (isRejectionReason(r.reason) ? r.reason : 'autre') as RejectionReason, count: r.count }));

  return {
    total,
    answered,
    accepted,
    rejected: answered - accepted,
    acceptance_rate: answered > 0 ? Math.round((accepted / answered) * 100) : 0,
    by_type: byType,
    by_country: byCountry,
    by_variant: byVariant,
    rejection_reasons: reasons,
  };
}

// ---------- Relance du sondage par e-mail (B4, phase 3) ----------

export interface PendingReminder {
  delivery_id: number;
  document_id: number;
  doc_title: string;
  type_name: string | null;
  user_id: number;
  user_name: string;
  user_email: string;
}

export interface ReminderMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Remises sans verdict éligibles à une relance : `accepted IS NULL`, jamais relancées
 * (`reminded_at IS NULL`), document en période de validité (`delivered`/`renewed`, non
 * archivé), et remise plus ancienne que `days` jours. RÈGLES de code verrouillées.
 */
export async function pendingAcceptanceReminders(days: number): Promise<PendingReminder[]> {
  if (days <= 0) return [];
  const threshold = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  return await db
    .select({
      delivery_id: deliveries.id,
      document_id: documents.id,
      doc_title: documents.title,
      type_name: documentTypes.name,
      user_id: users.id,
      user_name: users.name,
      user_email: users.email,
    })
    .from(deliveries)
    .innerJoin(documents, eq(deliveries.document_id, documents.id))
    .innerJoin(users, eq(users.id, deliveries.user_id))
    .leftJoin(documentTypes, eq(documentTypes.id, documents.document_type_id))
    .where(and(
      isNull(deliveries.accepted),
      isNull(deliveries.feedback_at),
      isNull(deliveries.reminded_at),
      or(eq(documents.status, 'delivered'), eq(documents.status, 'renewed')),
      lte(documents.created_at, new Date(threshold))
    ))
    .orderBy(deliveries.id);
}

/** Marque une remise comme relancée (une seule relance par remise, D1). */
export async function markDeliveryReminded(deliveryId: number): Promise<void> {
  await db.update(deliveries).set({ reminded_at: new Date() }).where(eq(deliveries.id, deliveryId));
}

/**
 * Balayage de relance du sondage : envoie un e-mail aux remises sans verdict plus anciennes
 * que `acceptance_reminder_days` jours (0 = désactivé). `sender` est injectable (tests) ;
 * par défaut, envoi via le mailer (repli console en dev). Une remise n'est marquée relancée
 * que si l'envoi n'a pas levé — un échec reste éligible au prochain balayage. Ne lève jamais.
 * Renvoie le nombre d'e-mails envoyés.
 */
export async function sweepAcceptanceReminders(daysOverride?: number, sender?: (mail: ReminderMail) => Promise<void>): Promise<number> {
  const days = daysOverride ?? Math.max(0, Number(await getSetting('acceptance_reminder_days') ?? 7));
  const pending = await pendingAcceptanceReminders(days);
  if (pending.length === 0) return 0;
  const siteName = await getSetting('site_name') ?? 'AfroDocs';
  let sent = 0;
  for (const p of pending) {
    const mail = buildAcceptanceReminderMail({
      userName: p.user_name,
      userEmail: p.user_email,
      siteName,
      docTitle: p.doc_title,
      typeName: p.type_name ?? undefined,
      days,
    });
    try {
      if (sender) await sender(mail);
      else await sendMail(mail);
      await markDeliveryReminded(p.delivery_id);
      sent += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ deliveryId: p.delivery_id, err: message.slice(0, 200) }, 'reminder-failed.');
    }
  }
  return sent;
}

/** Rejets récents pour l'admin (utilisateur, document, motif, détail, date). */
export async function recentRejections(limit = 15): Promise<{
  id: number;
  user_name: string;
  user_email: string;
  document_id: number;
  doc_title: string;
  type_name: string;
  country: string | null;
  rejection_reason: RejectionReason | null;
  details: string | null;
  feedback_at: string;
}[]> {
  const rows = await db.select({
    id: deliveries.id,
    user_name: users.name,
    user_email: users.email,
    document_id: deliveries.document_id,
    doc_title: documents.title,
    type_name: documentTypes.name,
    country: documents.country,
    rejection_reason: deliveries.rejection_reason,
    details: deliveries.details,
    feedback_at: deliveries.feedback_at,
  })
    .from(deliveries)
    .innerJoin(users, eq(users.id, deliveries.user_id))
    .innerJoin(documents, eq(documents.id, deliveries.document_id))
    .leftJoin(documentTypes, eq(documentTypes.id, documents.document_type_id))
    .where(eq(deliveries.accepted, false))
    .orderBy(desc(deliveries.id))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    user_name: r.user_name,
    user_email: r.user_email,
    document_id: r.document_id,
    doc_title: r.doc_title,
    type_name: r.type_name ?? '',
    country: r.country,
    rejection_reason: isRejectionReason(r.rejection_reason) ? r.rejection_reason : null,
    details: r.details === null || r.details === undefined ? null : String(r.details),
    feedback_at: String(r.feedback_at),
  }));
}
