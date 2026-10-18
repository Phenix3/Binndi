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
import { users, reworkRefusals } from '../schema.js';
import { eq, and } from 'drizzle-orm';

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
export function graceExpiresAt(reworkWarnedAt: string | null | undefined, graceDays: number): string | null {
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
export function sanctionStatus(opts: { is_active: number | boolean; rework_warned_at: string | null }, graceDays: number): SanctionStatus {
  if (!opts.is_active) return 'blocked';
  if (!opts.rework_warned_at) return 'active';
  const expires = graceExpiresAt(opts.rework_warned_at, graceDays);
  if (expires && new Date(expires).getTime() <= Date.now()) return 'active';
  return 'warned';
}

export async function applyReworkSanction(userId: number): Promise<ReworkSanctionResult> {
  const blockThreshold = Number(await getSetting('rework_refusal_block_threshold') ?? 0);
  if (blockThreshold <= 0) return { warned: false, blocked: false };

  const refusalCount = await db.select({ count: db.$count() }).from(reworkRefusals).where(eq(reworkRefusals.user_id, userId));
  if (Number(refusalCount[0]?.count) < blockThreshold) return { warned: false, blocked: false };

  const user = await db.select({
    name: users.name,
    email: users.email,
    role: users.role,
    is_active: users.is_active,
    rework_warned_at: users.rework_warned_at,
    rework_grace_count: users.rework_grace_count,
  }).from(users).where(eq(users.id, userId)).limit(1);

  if (!user[0] || user[0].role === 'admin' || !user[0].is_active) return { warned: false, blocked: false };
  const u = user[0];

  const siteName = await getSetting('site_name') ?? 'AfroDocs';
  const grace = Math.max(0, Number(await getSetting('rework_refusal_grace_refusals') ?? 2));
  const graceDays = Math.max(0, Number(await getSetting('rework_refusal_grace_days') ?? 7));

  let warnedAt = u.rework_warned_at;
  let graceCount = u.rework_grace_count ?? 0;

  // Délai de grâce expiré : l'avertissement en cours est caduc, le cycle repart de zéro.
  if (warnedAt !== null && graceDays > 0) {
    const expires = graceExpiresAt(warnedAt, graceDays);
    if (expires && new Date(expires).getTime() <= Date.now()) {
      await db.update(users).set({ rework_warned_at: null, rework_grace_count: 0 }).where(eq(users.id, userId));
      warnedAt = null;
      graceCount = 0;
    }
  }

  if (warnedAt === null) {
    if (grace === 0) {
      // Blocage immédiat au seuil, sans avertissement (comportement historique).
      return { warned: false, blocked: await doBlock(userId, siteName, u.name, u.email) };
    }
    // Premier dépassement du seuil : avertissement + ouverture du délai de grâce.
    await db.update(users).set({ rework_warned_at: new Date(), rework_grace_count: 0 }).where(eq(users.id, userId));
    const warnedRow = await db.select({ rework_warned_at: users.rework_warned_at }).from(users).where(eq(users.id, userId)).limit(1);
    const warnedAtNow = warnedRow[0]?.rework_warned_at ?? null;
    sendAccountWarningEmail({
      userName: u.name,
      userEmail: u.email,
      siteName,
      remainingRefusals: grace,
      graceExpiresAt: graceExpiresAt(warnedAtNow, graceDays),
    }).catch((mailErr) => {
      log.error({ err: mailErr }, 'Échec de l\'envoi de l\'e-mail d\'avertissement.');
    });
    // Alerte aux administrateurs (in-app + e-mail) : un compte vient de passer
    // en statut « Averti ». Dédupliquée par ref_key (un cycle = une alerte).
    const warnedExpiresAt = graceExpiresAt(warnedAtNow, graceDays);
    await notifyAdmins({
      type: 'user_warned',
      refKey: `user-warned:${userId}:${warnedAtNow}`,
      data: {
        user_id: userId,
        name: u.name,
        email: u.email,
        refusals: Number(refusalCount[0]?.count),
        remaining_refusals: grace,
        grace_expires_at: warnedExpiresAt,
      },
      mail: buildAdminUserWarnedMail({
        siteName,
        userName: u.name,
        userEmail: u.email,
        refusals: Number(refusalCount[0]?.count),
        remainingRefusals: grace,
        graceExpiresAt: warnedExpiresAt,
      }),
    });
    return { warned: true, blocked: false };
  }

  // Déjà averti : ce refus compte dans la fenêtre de grâce courante.
  graceCount += 1;
  if (graceCount >= grace) {
    return { warned: false, blocked: await doBlock(userId, siteName, u.name, u.email) };
  }
  await db.update(users).set({ rework_grace_count: graceCount }).where(eq(users.id, userId));
  return { warned: false, blocked: false };
}

async function doBlock(userId: number, siteName: string, userName: string, userEmail: string): Promise<boolean> {
  const result = await db.update(users)
    .set({
      is_active: false,
      blocked_at: new Date(),
      block_reason: 'Refus répétés du harness de modification (seuil atteint)',
      rework_warned_at: null,
      rework_grace_count: 0,
    })
    .where(and(eq(users.id, userId), eq(users.role, 'admin').not()));
  if ((result.rowCount ?? 0) <= 0) return false;
  // C2 sécurité : invalider toutes les sessions du compte automatiquement bloqué.
  invalidateUserSessions(userId);
  sendAccountBlockedEmail({ userName, userEmail, siteName }).catch((mailErr) => {
    log.error({ err: mailErr }, 'Échec de l\'envoi de l\'e-mail de blocage.');
  });
  return true;
}
