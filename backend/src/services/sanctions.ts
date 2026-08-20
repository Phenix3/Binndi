/**
 * Sanctions automatiques liées aux refus du harness de modification.
 *
 * Déroulé :
 * - Au premier dépassement du seuil de refus (réglage admin
 *   `rework_refusal_block_threshold`), un e-mail d'avertissement est envoyé une
 *   seule fois (`users.rework_warned_at` marqué) et le délai de grâce s'ouvre.
 * - Le blocage automatique n'est appliqué qu'après
 *   `rework_refusal_grace_refusals` refus supplémentaires comptabilisés dans la
 *   fenêtre courante (`users.rework_grace_count`, remis à zéro à l'avertissement).
 * - Le délai de grâce expire après `rework_refusal_grace_days` jours (0 = sans
 *   expiration) : à l'expiration, l'avertissement en cours est caduc et un
 *   nouveau cycle repart au prochain dépassement (nouvel avertissement).
 * - `rework_refusal_grace_refusals` = 0 : blocage immédiat au seuil, sans
 *   avertissement. Jamais sur un compte admin. Seuil 0 = sanctions désactivées.
 *
 * À appeler APRÈS l'enregistrement du refus dans `rework_refusals` (le comptage
 * inclut le refus courant). Les e-mails sont fire-and-forget : un échec d'envoi
 * ne doit jamais faire échouer le flux.
 */
import { db } from '../db.js';
import { getSetting } from './settings.js';
import { sendAccountBlockedEmail, sendAccountWarningEmail, buildAdminUserWarnedMail } from './mailer.js';
import { notifyAdmins } from './notifications.js';
import { createChildLogger } from './logger.js';
import { invalidateUserSessions } from '../middleware/auth.js';

const log = createChildLogger('sanctions');

export interface ReworkSanctionResult {
  warned: boolean;
  blocked: boolean;
}

/**
 * Date ISO d'expiration du délai de grâce (avertissement + `graceDays` jours).
 * Renvoie null si aucun avertissement ou si le délai est illimité (0 jour).
 * Fonction pure, testable — utilisée par le service et par l'UI admin.
 */
export function graceExpiresAt(reworkWarnedAt: string | null, graceDays: number): string | null {
  if (!reworkWarnedAt || graceDays <= 0) return null;
  const d = new Date(reworkWarnedAt.endsWith('Z') ? reworkWarnedAt : `${reworkWarnedAt}Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + graceDays);
  return d.toISOString();
}

export type SanctionStatus = 'blocked' | 'warned' | 'active';

/**
 * Statut de sanction courant d'un utilisateur, tel qu'affiché dans l'admin.
 * Un avertissement dont le délai de grâce est expiré redevient « active ».
 * Fonction pure, testable.
 */
export function sanctionStatus(
  opts: { is_active: number | boolean; rework_warned_at: string | null },
  graceDays: number
): SanctionStatus {
  if (!opts.is_active) return 'blocked';
  if (!opts.rework_warned_at) return 'active';
  const expires = graceExpiresAt(opts.rework_warned_at, graceDays);
  if (expires && new Date(expires).getTime() <= Date.now()) return 'active';
  return 'warned';
}

export function applyReworkSanction(userId: number): ReworkSanctionResult {
  const blockThreshold = Number(getSetting('rework_refusal_block_threshold') ?? 0);
  if (blockThreshold <= 0) return { warned: false, blocked: false };

  const refusalCount = (db.prepare('SELECT COUNT(*) as c FROM rework_refusals WHERE user_id = ?').get(userId) as { c: number }).c;
  if (refusalCount < blockThreshold) return { warned: false, blocked: false };

  const user = db.prepare('SELECT name, email, role, is_active, rework_warned_at, rework_grace_count FROM users WHERE id = ?').get(userId) as
    | { name: string; email: string; role: string; is_active: number; rework_warned_at: string | null; rework_grace_count: number | null }
    | undefined;
  if (!user || user.role === 'admin' || !user.is_active) return { warned: false, blocked: false };

  const siteName = getSetting('site_name') ?? 'AfroDocs';
  const grace = Math.max(0, Number(getSetting('rework_refusal_grace_refusals') ?? 2));
  const graceDays = Math.max(0, Number(getSetting('rework_refusal_grace_days') ?? 7));

  let warnedAt = user.rework_warned_at;
  let graceCount = user.rework_grace_count ?? 0;

  // Délai de grâce expiré : l'avertissement en cours est caduc, le cycle repart de zéro.
  if (warnedAt !== null && graceDays > 0) {
    const expires = graceExpiresAt(warnedAt, graceDays);
    if (expires && new Date(expires).getTime() <= Date.now()) {
      db.prepare('UPDATE users SET rework_warned_at = NULL, rework_grace_count = 0 WHERE id = ?').run(userId);
      warnedAt = null;
      graceCount = 0;
    }
  }

  if (warnedAt === null) {
    if (grace === 0) {
      // Blocage immédiat au seuil, sans avertissement (comportement historique).
      return { warned: false, blocked: doBlock(userId, siteName, user.name, user.email) };
    }
    // Premier dépassement du seuil : avertissement + ouverture du délai de grâce.
    db.prepare("UPDATE users SET rework_warned_at = datetime('now'), rework_grace_count = 0 WHERE id = ?").run(userId);
    const warnedAtNow = (db.prepare('SELECT rework_warned_at FROM users WHERE id = ?').get(userId) as { rework_warned_at: string }).rework_warned_at;
    sendAccountWarningEmail({
      userName: user.name,
      userEmail: user.email,
      siteName,
      remainingRefusals: grace,
      graceExpiresAt: graceExpiresAt(warnedAtNow, graceDays),
    }).catch((mailErr) => {
      log.error({ err: mailErr }, 'Échec de l\'envoi de l\'e-mail d\'avertissement.');
    });
    // Alerte aux administrateurs (in-app + e-mail) : un compte vient de passer
    // en statut « Averti ». Dédupliquée par ref_key (un cycle = une alerte).
    const warnedExpiresAt = graceExpiresAt(warnedAtNow, graceDays);
    notifyAdmins({
      type: 'user_warned',
      refKey: `user-warned:${userId}:${warnedAtNow}`,
      data: {
        user_id: userId,
        name: user.name,
        email: user.email,
        refusals: refusalCount,
        remaining_refusals: grace,
        grace_expires_at: warnedExpiresAt,
      },
      mail: buildAdminUserWarnedMail({
        siteName,
        userName: user.name,
        userEmail: user.email,
        refusals: refusalCount,
        remainingRefusals: grace,
        graceExpiresAt: warnedExpiresAt,
      }),
    });
    return { warned: true, blocked: false };
  }

  // Déjà averti : ce refus compte dans la fenêtre de grâce courante.
  graceCount += 1;
  if (graceCount >= grace) {
    return { warned: false, blocked: doBlock(userId, siteName, user.name, user.email) };
  }
  db.prepare('UPDATE users SET rework_grace_count = ? WHERE id = ?').run(graceCount, userId);
  return { warned: false, blocked: false };
}

function doBlock(userId: number, siteName: string, userName: string, userEmail: string): boolean {
  const res = db
    .prepare(
      "UPDATE users SET is_active = 0, blocked_at = datetime('now'), block_reason = ?, rework_warned_at = NULL, rework_grace_count = 0 WHERE id = ? AND role != 'admin'"
    )
    .run('Refus répétés du harness de modification (seuil atteint)', userId);
  if (res.changes <= 0) return false;
  // C2 sécurité : invalider toutes les sessions du compte automatiquement bloqué.
  invalidateUserSessions(userId);
  sendAccountBlockedEmail({ userName, userEmail, siteName }).catch((mailErr) => {
    log.error({ err: mailErr }, 'Échec de l\'envoi de l\'e-mail de blocage.');
  });
  return true;
}
