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
 * (destinataire, alerte, cycle d'avertissement) — `INSERT OR IGNORE` sur
 * l'index unique (user_id, ref_key). Une même alerte n'est donc jamais
 * re-créée (ni re-mailée) pour le même cycle.
 *
 * Les e-mails d'alerte aux admins sont fire-and-forget : un échec d'envoi ne
 * doit jamais faire échouer le flux (repli console tant que le SMTP n'est pas
 * configuré, comme dans mailer.ts).
 */
import { db } from '../db.js';
import { getSetting } from './settings.js';
import { sendMail, buildAdminGraceExpiryMail } from './mailer.js';
import { graceExpiresAt } from './sanctions.js';
import { createChildLogger } from './logger.js';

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
export function createNotification(opts: { userId: number; type: string; refKey: string; data?: Record<string, unknown> }): boolean {
  const res = db
    .prepare('INSERT OR IGNORE INTO notifications (user_id, type, ref_key, data) VALUES (?,?,?,?)')
    .run(opts.userId, opts.type, opts.refKey, JSON.stringify(opts.data ?? {}));
  return res.changes > 0;
}

/**
 * Crée la notification chez chaque administrateur actif et envoie l'e-mail
 * d'alerte correspondant (une seule fois par destinataire, grâce à ref_key).
 * Renvoie le nombre de notifications effectivement insérées.
 */
export function notifyAdmins(opts: {
  type: string;
  refKey: string;
  data: Record<string, unknown>;
  mail: AdminAlertMail;
}): number {
  const admins = db
    .prepare("SELECT id, email FROM users WHERE role = 'admin' AND is_active = 1")
    .all() as { id: number; email: string }[];
  let inserted = 0;
  for (const admin of admins) {
    if (!createNotification({ userId: admin.id, type: opts.type, refKey: opts.refKey, data: opts.data })) continue;
    inserted += 1;
    sendMail({ to: admin.email, subject: opts.mail.subject, text: opts.mail.text, html: opts.mail.html }).catch((err) => {
      log.error({ err }, 'Échec de l\'envoi de l\'e-mail d\'alerte admin.');
    });
  }
  return inserted;
}

/** Liste les notifications d'un destinataire, de la plus récente à la plus ancienne. */
export function listNotifications(userId: number, limit = 50): NotificationRow[] {
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT ?')
    .all(userId, limit) as (Omit<NotificationRow, 'data'> & { data: string })[];
  return rows.map((r) => ({ ...r, data: JSON.parse(r.data) }));
}

export function unreadNotificationsCount(userId: number): number {
  return (db.prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId) as { c: number }).c;
}

/**
 * Marque une notification comme lue. Renvoie false si elle n'existe pas,
 * n'appartient pas au destinataire, ou est déjà lue (transition non-lu → lu
 * uniquement).
 */
export function markNotificationRead(id: number, userId: number): boolean {
  const res = db
    .prepare("UPDATE notifications SET read_at = datetime('now') WHERE id = ? AND user_id = ? AND read_at IS NULL")
    .run(id, userId);
  return res.changes > 0;
}

/** Marque toutes les notifications d'un destinataire comme lues. */
export function markAllNotificationsRead(userId: number): number {
  const res = db
    .prepare("UPDATE notifications SET read_at = COALESCE(read_at, datetime('now')) WHERE user_id = ? AND read_at IS NULL")
    .run(userId);
  return res.changes;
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
export function sweepGraceExpirations(): number {
  const graceDays = Math.max(0, Number(getSetting('rework_refusal_grace_days') ?? 7));
  const alertDays = Math.max(0, Number(getSetting('rework_refusal_grace_alert_days') ?? 2));
  if (graceDays <= 0 || alertDays <= 0) return 0;

  const rows = db
    .prepare("SELECT id, name, email, rework_warned_at FROM users WHERE role != 'admin' AND is_active = 1 AND rework_warned_at IS NOT NULL")
    .all() as { id: number; name: string; email: string; rework_warned_at: string }[];

  const siteName = getSetting('site_name') ?? 'AfroDocs';
  const now = Date.now();
  let created = 0;

  for (const u of rows) {
    const expires = graceExpiresAt(u.rework_warned_at, graceDays);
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
    created += notifyAdmins({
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
