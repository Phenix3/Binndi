import { db } from '../db.js';
import type { AcceptanceGroup, AcceptanceStats, Delivery, DeliveryFeedbackInput, RejectionReason } from '../types.js';
import { REJECTION_REASONS } from '../types.js';
import { getCountry } from '../data/countries.js';
import { getSetting } from './settings.js';
import { buildAcceptanceReminderMail, sendMail } from './mailer.js';
import { createChildLogger } from './logger.js';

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

function loadDocRow(docId: number): { id: number; user_id: number; status: string; format_variant_id: number | null } | undefined {
  return db.prepare('SELECT id, user_id, status, format_variant_id FROM documents WHERE id = ?').get(docId) as
    | { id: number; user_id: number; status: string; format_variant_id: number | null }
    | undefined;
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
export function createDelivery(docId: number): void {
  try {
    const doc = loadDocRow(docId);
    if (!doc) {
      log.debug({ docId }, 'delivery-skipped : document introuvable.');
      return;
    }
    db.prepare(
      'INSERT INTO deliveries (document_id, user_id, format_variant_id) VALUES (?,?,?)'
    ).run(docId, doc.user_id, doc.format_variant_id ?? null);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error({ docId, err: message.slice(0, 200) }, 'delivery-failed.');
  }
}

/** Dernière remise d'un document (tie-break déterministe : id maximal). */
export function latestDelivery(docId: number): Delivery | null {
  const row = db.prepare('SELECT * FROM deliveries WHERE document_id = ? ORDER BY id DESC LIMIT 1').get(docId);
  return row ? parseDeliveryRow(row) : null;
}

/**
 * Pose (ou remplace) le verdict post-livraison sur la dernière remise d'un document.
 * Garde-fous : appartenance, statut delivered/renewed, remise existante, motif requis
 * si refus. Aucune création de remise, aucun changement de statut.
 */
export function recordFeedback(docId: number, userId: number, input: DeliveryFeedbackInput): Delivery {
  const doc = loadDocRow(docId);
  if (!doc || doc.user_id !== userId) {
    throw new FeedbackError('Document introuvable', 404);
  }
  if (doc.status !== 'delivered' && doc.status !== 'renewed') {
    throw new FeedbackError('Le document doit être délivré ou renouvelé pour renseigner le verdict.', 409);
  }
  const delivery = latestDelivery(docId);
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
  db.prepare(
    `UPDATE deliveries SET accepted = ?, rejection_reason = ?, details = ?, feedback_at = datetime('now') WHERE id = ?`
  ).run(input.accepted ? 1 : 0, reason, details, delivery.id);
  return latestDelivery(docId)!;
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
export function acceptanceStats(): AcceptanceStats {
  const overall = db
    .prepare(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN accepted IS NOT NULL THEN 1 ELSE 0 END) as answered,
              SUM(CASE WHEN accepted = 1 THEN 1 ELSE 0 END) as accepted
       FROM deliveries`
    )
    .get() as { total: number; answered: number | null; accepted: number | null };
  const total = Number(overall.total ?? 0);
  const answered = Number(overall.answered ?? 0);
  const accepted = Number(overall.accepted ?? 0);

  const byType = (
    db
      .prepare(
        `SELECT dt.name as label, COUNT(dv.id) as total,
                SUM(CASE WHEN dv.accepted IS NOT NULL THEN 1 ELSE 0 END) as answered,
                SUM(CASE WHEN dv.accepted = 1 THEN 1 ELSE 0 END) as accepted
         FROM deliveries dv
         JOIN documents d ON d.id = dv.document_id
         JOIN document_types dt ON dt.id = d.document_type_id
         GROUP BY d.document_type_id ORDER BY total DESC LIMIT 15`
      )
      .all() as CountRow[]
  ).map((r) => toGroup({ ...r, key: r.label }));

  const byCountry = (
    db
      .prepare(
        `SELECT COALESCE(d.country, '—') as label, COUNT(dv.id) as total,
                SUM(CASE WHEN dv.accepted IS NOT NULL THEN 1 ELSE 0 END) as answered,
                SUM(CASE WHEN dv.accepted = 1 THEN 1 ELSE 0 END) as accepted
         FROM deliveries dv
         JOIN documents d ON d.id = dv.document_id
         GROUP BY d.country ORDER BY total DESC LIMIT 15`
      )
      .all() as CountRow[]
  ).map((r) => toGroup({ ...r, key: r.label }));

  const byVariant = (
    db
      .prepare(
        `SELECT COALESCE(dv.format_variant_id, 0) as vid, COUNT(dv.id) as total,
                SUM(CASE WHEN dv.accepted IS NOT NULL THEN 1 ELSE 0 END) as answered,
                SUM(CASE WHEN dv.accepted = 1 THEN 1 ELSE 0 END) as accepted
         FROM deliveries dv
         GROUP BY dv.format_variant_id ORDER BY total DESC LIMIT 15`
      )
      .all() as { vid: number; total: number; answered: number | null; accepted: number | null }[]
  ).map((r) => {
    const label =
      r.vid === 0
        ? 'Sans variant'
        : (() => {
            const row = db.prepare('SELECT country, institution_kind FROM doc_format_variants WHERE id = ?').get(r.vid) as
              | { country: string | null; institution_kind: string }
              | undefined;
            if (!row) return `Variant #${r.vid}`;
            const country = row.country ? getCountry(row.country)?.name ?? row.country : 'Tous pays';
            return `${country} · ${row.institution_kind}`;
          })();
    return toGroup({ key: String(r.vid), label, total: r.total, answered: Number(r.answered ?? 0), accepted: Number(r.accepted ?? 0) });
  });

  const reasons = (
    db
      .prepare(
        `SELECT rejection_reason as reason, COUNT(*) as count
         FROM deliveries WHERE accepted = 0 AND rejection_reason IS NOT NULL
         GROUP BY rejection_reason ORDER BY count DESC`
      )
      .all() as { reason: string; count: number }[]
  ).map((r) => ({ reason: (isRejectionReason(r.reason) ? r.reason : 'autre') as RejectionReason, count: r.count }));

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
export function pendingAcceptanceReminders(days: number): PendingReminder[] {
  if (days <= 0) return [];
  return db
    .prepare(
      `SELECT dv.id as delivery_id, d.id as document_id, d.title as doc_title, dt.name as type_name,
              u.id as user_id, u.name as user_name, u.email as user_email
       FROM deliveries dv
       JOIN documents d ON d.id = dv.document_id
       JOIN users u ON u.id = dv.user_id
       LEFT JOIN document_types dt ON dt.id = d.document_type_id
       WHERE dv.accepted IS NULL AND dv.feedback_at IS NULL AND dv.reminded_at IS NULL
         AND d.status IN ('delivered', 'renewed')
         AND dv.created_at <= datetime('now', ?)
       ORDER BY dv.id ASC`
    )
    .all(`-${Math.max(1, Math.floor(days))} days`) as PendingReminder[];
}

/** Marque une remise comme relancée (une seule relance par remise, D1). */
export function markDeliveryReminded(deliveryId: number): void {
  db.prepare("UPDATE deliveries SET reminded_at = datetime('now') WHERE id = ?").run(deliveryId);
}

/**
 * Balayage de relance du sondage : envoie un e-mail aux remises sans verdict plus anciennes
 * que `acceptance_reminder_days` jours (0 = désactivé). `sender` est injectable (tests) ;
 * par défaut, envoi via le mailer (repli console en dev). Une remise n'est marquée relancée
 * que si l'envoi n'a pas levé — un échec reste éligible au prochain balayage. Ne lève jamais.
 * Renvoie le nombre d'e-mails envoyés.
 */
export async function sweepAcceptanceReminders(daysOverride?: number, sender?: (mail: ReminderMail) => Promise<void>): Promise<number> {
  const days = daysOverride ?? Math.max(0, Number(getSetting('acceptance_reminder_days') ?? 7));
  const pending = pendingAcceptanceReminders(days);
  if (pending.length === 0) return 0;
  const siteName = getSetting('site_name') ?? 'AfroDocs';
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
      markDeliveryReminded(p.delivery_id);
      sent += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ deliveryId: p.delivery_id, err: message.slice(0, 200) }, 'reminder-failed.');
    }
  }
  return sent;
}

/** Rejets récents pour l'admin (utilisateur, document, motif, détail, date). */
export function recentRejections(limit = 15): {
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
}[] {
  return db
    .prepare(
      `SELECT dv.id, u.name as user_name, u.email as user_email, dv.document_id, d.title as doc_title,
              dt.name as type_name, d.country, dv.rejection_reason, dv.details, dv.feedback_at
       FROM deliveries dv
       JOIN users u ON u.id = dv.user_id
       JOIN documents d ON d.id = dv.document_id
       LEFT JOIN document_types dt ON dt.id = d.document_type_id
       WHERE dv.accepted = 0
       ORDER BY dv.id DESC LIMIT ?`
    )
    .all(limit) as {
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
  }[];
}
