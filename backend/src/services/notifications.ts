/**
 * Notifications in-app destinées aux administrateurs.
 *
 * Deux types d'alertes sont émis par la chaîne de sanctions :
 * - `user_warned`    : un compte vient de passer en statut « Averti » (premier
 *                      dépassement du seuil de refus du harness).
 * - `grace_expiring` : le délai de grâce d'un compte averti approche de son
 *                      expiration (fenêtre configurée par le réglage
 *                      `rework_refusal_grace_alert_days`).
 *
 * Déduplication : chaque notification porte une `ref_key` unique par
 * (destinataire, alerte, cycle d'avertissement) — `INSERT ... ON CONFLICT` sur
 * l'index unique (user_id, ref_key). Une même alerte n'est donc jamais
 * re-créée (ni re-mailée) pour le même cycle.
 *
 * Les e-mails d'alerte aux admins sont fire-and-forget : un échec d'envoi ne
 * doit jamais faire échouer le flux.
 */
import { db } from '../db.js';
import { getSetting } from './settings.js';
import { sendMail, buildAdminGraceExpiryMail } from './mailer.js';
import { graceExpiresAt } from './sanctions.js';
import { createChildLogger } from './logger.js';
import { users, notifications } from '../schema.js';
import { eq, and, isNotNull, desc } from 'drizzle-orm';

const log = createChildLogger('notifications');

export interface NotificationRow {
  id: number;
  user_id: number;
  type: string;
  ref_key: string;
  data: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

export interface AdminAlertMail {
  subject: string;
  text: string;
  html: string;
}

/**
 * Crée une notification pour un destinataire. Renvoie true si la ligne a été
 * insérée, false si une notification identique (user_id + ref_key) existe déjà.
 */
export async function createNotification(opts: {
  userId: number;
  type: string;
  refKey: string;
  data?: Record<string, unknown>;
}): Promise<boolean> {
  try {
    await db.insert(notifications).values({
      user_id: opts.userId,
      type: opts.type,
      ref_key: opts.refKey,
      data: opts.data ?? {},
    }).onConflictDoNothing({
      target: [notifications.user_id, notifications.ref_key],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Crée la notification chez chaque administrateur actif et envoie l'e-mail
 * d'alerte correspondant (une seule fois par destinataire, grâce à ref_key).
 * Renvoie le nombre de notifications effectivement insérées.
 */
export async function notifyAdmins(opts: {
  type: string;
  refKey: string;
  data: Record<string, unknown>;
  mail: AdminAlertMail;
}): Promise<number> {
  const admins = await db.select({ id: users.id, email: users.email }).from(users).where(and(eq(users.role, 'admin'), eq(users.is_active, true)));
  let inserted = 0;
  for (const admin of admins) {
    const created = await createNotification({ userId: admin.id, type: opts.type, refKey: opts.refKey, data: opts.data });
    if (!created) continue;
    inserted += 1;
    sendMail({ to: admin.email, subject: opts.mail.subject, text: opts.mail.text, html: opts.mail.html }).catch((err) => {
      log.error({ err }, 'Échec de l\'envoi de l\'e-mail d\'alerte admin.');
    });
  }
  return inserted;
}

/** Liste les notifications d'un destinataire, de la plus récente à la plus ancienne. */
export async function listNotifications(userId: number, limit = 50): Promise<NotificationRow[]> {
  const rows = await db.select().from(notifications).where(eq(notifications.user_id, userId)).orderBy(desc(notifications.id)).limit(limit);
  return rows.map((r) => ({ ...r, data: typeof r.data === 'string' ? JSON.parse(r.data) : r.data }));
}

export async function unreadNotificationsCount(userId: number): Promise<number> {
  const row = await db.select({ count: db.$count() }).from(notifications).where(and(eq(notifications.user_id, userId), isNotNull(notifications.read_at).not())).limit(1);
  return Number(row[0]?.count ?? 0);
}

/**
 * Marque une notification comme lue. Renvoie false si elle n'existe pas,
 * n'appartient pas au destinataire, ou est déjà lue.
 */
export async function markNotificationRead(id: number, userId: number): Promise<boolean> {
  const result = await db.update(notifications).set({ read_at: new Date() }).where(and(eq(notifications.id, id), eq(notifications.user_id, userId), isNotNull(notifications.read_at).not()));
  return (result.rowCount ?? 0) > 0;
}

/** Marque toutes les notifications d'un destinataire comme lues. */
export async function markAllNotificationsRead(userId: number): Promise<number> {
  const result = await db.update(notifications).set({ read_at: new Date() }).where(and(eq(notifications.user_id, userId), isNotNull(notifications.read_at).not()));
  return result.rowCount ?? 0;
}

/**
 * Balayage des délais de grâce proches de l'expiration : pour chaque compte
 * averti dont la grâce expire dans `rework_refusal_grace_alert_days` jours
 * (0 = désactivé), une alerte `grace_expiring` est émise aux administrateurs —
 * une seule fois par cycle d'avertissement grâce à ref_key.
 *
 * Appelé au démarrage du serveur puis périodiquement (index.ts). Renvoie le
 * nombre de nouvelles alertes créées.
 */
export async function sweepGraceExpirations(): Promise<number> {
  const graceDays = Math.max(0, Number(await getSetting('rework_refusal_grace_days') ?? 7));
  const alertDays = Math.max(0, Number(await getSetting('rework_refusal_grace_alert_days') ?? 2));
  if (graceDays <= 0 || alertDays <= 0) return 0;

  const rows = await db.select({ id: users.id, name: users.name, email: users.email, rework_warned_at: users.rework_warned_at }).from(users).where(and(eq(users.role, 'admin').not(), eq(users.is_active, true), isNotNull(users.rework_warned_at)));

  const siteName = await getSetting('site_name') ?? 'AfroDocs';
  const now = Date.now();
  let created = 0;

  for (const u of rows) {
    const expires = graceExpiresAt(u.rework_warned_at ?? undefined, graceDays);
    if (!expires) continue;
    const msLeft = new Date(expires).getTime() - now;
    const daysLeft = Math.ceil(msLeft / 86400000);
    if (msLeft <= 0 || daysLeft > alertDays) continue;

    const data: Record<string, unknown> = {
      user_id: u.id,
      name: u.name,
      email: u.email,
      grace_expires_at: expires,
      days_left: daysLeft,
    };
    created += await notifyAdmins({
      type: 'grace_expiring',
      refKey: `grace-expiring:${u.id}:${u.rework_warned_at}`,
      data,
      mail: buildAdminGraceExpiryMail({
        siteName,
        userName: u.name,
        userEmail: u.email,
        graceExpiresAt: expires,
        daysLeft,
      }),
    });
  }
  return created;
}
