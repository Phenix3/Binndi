import nodemailer from 'nodemailer';
import { getSetting } from './settings.js';
import { createChildLogger } from './logger.js';

const log = createChildLogger('mail');

/**
 * Service d'envoi d'e-mails (SMTP).
 *
 * La configuration provient des réglages admin (`smtp_host`, `smtp_port`,
 * `smtp_user`, `smtp_pass`, `smtp_from`, `mail_enabled`). Le mot de passe SMTP
 * n'est jamais renvoyé par l'API (écriture seule).
 *
 * Tant que `mail_enabled` n'est pas activé (ou que le SMTP n'est pas configuré),
 * les e-mails sont journalisés en console (`[mail:dev]`) afin que le
 * développement reste fonctionnel — le flux ne doit jamais échouer à cause du mail.
 */

export interface MailConfig {
  enabled: boolean;
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
}

export async function getMailConfig(): Promise<MailConfig> {
  return {
    enabled: (await getSetting('mail_enabled')) === '1',
    host: (await getSetting('smtp_host')) ?? '',
    port: Number((await getSetting('smtp_port')) ?? 587),
    user: (await getSetting('smtp_user')) ?? '',
    pass: (await getSetting('smtp_pass')) ?? '',
    from: (await getSetting('smtp_from')) ?? '',
  };
}

export async function isMailConfigured(): Promise<boolean> {
  const cfg = await getMailConfig();
  return cfg.enabled && cfg.host.trim() !== '' && cfg.from.trim() !== '';
}

export interface SentMail {
  sent: boolean;
  channel: 'smtp' | 'console';
}

export async function sendMail(opts: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<SentMail> {
  const cfg = await getMailConfig();
  if (!await isMailConfigured()) {
    log.debug({ to: opts.to, subject: opts.subject }, '[mail:dev] E-mail non configuré, journalisé en console.');
    return { sent: false, channel: 'console' };
  }
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
  });
  await transporter.sendMail({
    from: cfg.from,
    to: opts.to,
    subject: opts.subject,
    text: opts.text,
    ...(opts.html ? { html: opts.html } : {}),
  });
  return { sent: true, channel: 'smtp' };
}

/**
 * Compose l'e-mail de blocage de compte (pur, testable).
 *
 * - `blockedBy: 'auto'` (défaut) : blocage automatique au seuil de refus du harness.
 * - `blockedBy: 'manual'` : blocage par un administrateur.
 * - `reason` : motif personnalisé (ex. saisi par l'admin) ; s'il est fourni, il est
 *   repris tel quel dans l'e-mail. Sans raison, le texte par défaut du mode est utilisé.
 */
export function buildAccountBlockedMail(opts: {
  userName: string;
  userEmail: string;
  siteName: string;
  blockedBy?: 'auto' | 'manual';
  reason?: string;
}): { to: string; subject: string; text: string; html: string } {
  const { userName, userEmail, siteName } = opts;
  const blockedBy = opts.blockedBy ?? 'auto';
  const reason = opts.reason?.trim() || '';
  const subject = `Votre compte ${siteName} a été bloqué`;
  const intro =
    blockedBy === 'manual'
      ? `Votre compte ${siteName} a été bloqué par un administrateur.`
      : `Votre compte ${siteName} a été automatiquement bloqué : plusieurs de vos demandes de modification de document ont été refusées parce qu'elles ne concernaient pas le document à modifier (hors périmètre du service).`;
  const reasonLine = reason ? `Motif : ${reason}` : '';
  const text = [
    `Bonjour ${userName},`,
    '',
    intro,
    ...(reasonLine ? ['', reasonLine] : []),
    '',
    'Que faire ?',
    '- Si vous pensez qu’il s’agit d’une erreur, contactez le support en répondant à cet e-mail.',
    '- Le blocage peut être levé par un administrateur après vérification de votre compte.',
    '',
    'Nous restons à votre disposition.',
    `L’équipe ${siteName}`,
  ].join('\n');
  const html = [
    `<p>Bonjour <strong>${escapeHtml(userName)}</strong>,</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    ...(reasonLine ? [`<p><strong>Motif :</strong> ${escapeHtml(reason)}</p>`] : []),
    '<p><strong>Que faire ?</strong></p>',
    '<ul>',
    '<li>Si vous pensez qu’il s’agit d’une erreur, contactez le support en répondant à cet e-mail.</li>',
    '<li>Le blocage peut être levé par un administrateur après vérification de votre compte.</li>',
    '</ul>',
    `<p>Nous restons à votre disposition.<br>L’équipe ${escapeHtml(siteName)}</p>`,
  ].join('\n');
  return { to: userEmail, subject, text, html };
}

/** Envoie l'e-mail de blocage (ne lève jamais : les échecs sont journalisés). */
export async function sendAccountBlockedEmail(opts: {
  userName: string;
  userEmail: string;
  siteName: string;
  blockedBy?: 'auto' | 'manual';
  reason?: string;
}): Promise<SentMail> {
  const mail = buildAccountBlockedMail(opts);
  return sendMail(mail);
}

/**
 * Compose l'e-mail d'avertissement avant blocage automatique (pur, testable).
 * Envoyé une seule fois au premier dépassement du seuil de refus : l'utilisateur
 * dispose encore de `remainingRefusals` dépassements avant le blocage automatique.
 */
export function buildAccountWarningMail(opts: {
  userName: string;
  userEmail: string;
  siteName: string;
  remainingRefusals: number;
  /** Date ISO d'expiration du délai de grâce, si configuré (mentionnée dans l'e-mail). */
  graceExpiresAt?: string | null;
}): { to: string; subject: string; text: string; html: string } {
  const { userName, userEmail, siteName } = opts;
  const remainingRefusals = Math.max(1, Math.floor(opts.remainingRefusals));
  const subject = `Avertissement : votre compte ${siteName} risque d'être bloqué`;
  const consequence =
    remainingRefusals === 1
      ? 'si une nouvelle demande hors périmètre est refusée, votre compte sera automatiquement bloqué.'
      : `si ${remainingRefusals} nouvelles demandes hors périmètre sont refusées, votre compte sera automatiquement bloqué.`;
  const expiryLine = opts.graceExpiresAt ? `Vous disposez de ce délai jusqu'au ${formatFrenchDate(opts.graceExpiresAt)}.` : '';
  const text = [
    `Bonjour ${userName},`,
    '',
    'Plusieurs de vos demandes de modification de document ont été refusées car elles ne concernaient pas le document à modifier (hors périmètre du service).',
    '',
    `Ceci est un dernier avertissement : ${consequence}`,
    ...(expiryLine ? ['', expiryLine] : []),
    '',
    'Que faire ?',
    '- Ne demandez que des modifications directement liées au document affiché.',
    '- Si vous pensez qu’il s’agit d’une erreur, contactez le support en répondant à cet e-mail.',
    '',
    'Nous restons à votre disposition.',
    `L’équipe ${siteName}`,
  ].join('\n');
  const html = [
    `<p>Bonjour <strong>${escapeHtml(userName)}</strong>,</p>`,
    `<p>Plusieurs de vos demandes de modification de document ont été refusées car elles ne concernaient pas le document à modifier (hors périmètre du service).</p>`,
    `<p><strong>Ceci est un dernier avertissement :</strong> ${escapeHtml(consequence)}</p>`,
    ...(expiryLine ? [`<p>${escapeHtml(expiryLine)}</p>`] : []),
    '<p><strong>Que faire ?</strong></p>',
    '<ul>',
    '<li>Ne demandez que des modifications directement liées au document affiché.</li>',
    '<li>Si vous pensez qu’il s’agit d’une erreur, contactez le support en répondant à cet e-mail.</li>',
    '</ul>',
    `<p>Nous restons à votre disposition.<br>L’équipe ${escapeHtml(siteName)}</p>`,
  ].join('\n');
  return { to: userEmail, subject, text, html };
}

/** Envoie l'e-mail d'avertissement (ne lève jamais : les échecs sont journalisés). */
export async function sendAccountWarningEmail(opts: {
  userName: string;
  userEmail: string;
  siteName: string;
  remainingRefusals: number;
  graceExpiresAt?: string | null;
}): Promise<SentMail> {
  const mail = buildAccountWarningMail(opts);
  return sendMail(mail);
}

/** Compose l'e-mail de réactivation de compte (pur, testable). */
export function buildAccountReactivatedMail(opts: {
  userName: string;
  userEmail: string;
  siteName: string;
}): { to: string; subject: string; text: string; html: string } {
  const { userName, userEmail, siteName } = opts;
  const subject = `Votre compte ${siteName} a été réactivé`;
  const text = [
    `Bonjour ${userName},`,
    '',
    `Bonne nouvelle : votre compte ${siteName} a été réactivé par un administrateur. Vous pouvez de nouveau vous connecter et utiliser le service.`,
    '',
    'Que faire ?',
    '- Connectez-vous avec votre adresse e-mail et votre mot de passe habituels.',
    '- Si vous pensez qu’il s’agit d’une erreur, contactez le support en répondant à cet e-mail.',
    '',
    'Nous restons à votre disposition.',
    `L’équipe ${siteName}`,
  ].join('\n');
  const html = [
    `<p>Bonjour <strong>${escapeHtml(userName)}</strong>,</p>`,
    `<p>Bonne nouvelle : votre compte <strong>${escapeHtml(siteName)}</strong> a été réactivé par un administrateur. Vous pouvez de nouveau vous connecter et utiliser le service.</p>`,
    '<p><strong>Que faire ?</strong></p>',
    '<ul>',
    '<li>Connectez-vous avec votre adresse e-mail et votre mot de passe habituels.</li>',
    '<li>Si vous pensez qu’il s’agit d’une erreur, contactez le support en répondant à cet e-mail.</li>',
    '</ul>',
    `<p>Nous restons à votre disposition.<br>L’équipe ${escapeHtml(siteName)}</p>`,
  ].join('\n');
  return { to: userEmail, subject, text, html };
}

/** Envoie l'e-mail de réactivation (ne lève jamais : les échecs sont journalisés). */
export async function sendAccountReactivatedEmail(opts: {
  userName: string;
  userEmail: string;
  siteName: string;
}): Promise<SentMail> {
  const mail = buildAccountReactivatedMail(opts);
  return sendMail(mail);
}

/** Compose l'e-mail d'alerte admin « compte passé en Averti » (pur, testable). */
export function buildAdminUserWarnedMail(opts: {
  siteName: string;
  userName: string;
  userEmail: string;
  refusals: number;
  remainingRefusals: number;
  graceExpiresAt?: string | null;
}): { subject: string; text: string; html: string } {
  const { siteName, userName, userEmail } = opts;
  const remainingRefusals = Math.max(1, Math.floor(opts.remainingRefusals));
  const subject = `Alerte : ${userName} est passé en statut « Averti »`;
  const expiryLine = opts.graceExpiresAt
    ? `Le délai de grâce expire le ${formatFrenchDate(opts.graceExpiresAt)}.`
    : 'Le délai de grâce est sans expiration.';
  const consequence =
    remainingRefusals === 1
      ? 'le compte sera automatiquement bloqué à la prochaine demande hors périmètre.'
      : `le compte sera automatiquement bloqué après ${remainingRefusals} nouvelles demandes hors périmètre.`;
  const text = [
    'Bonjour,',
    '',
    `Le compte « ${userName} » (${userEmail}) a dépassé le seuil de refus du harness de modification (${opts.refusals} refus) et est passé en statut « Averti ».`,
    '',
    `Cet avertissement est le dernier : ${consequence}`,
    expiryLine,
    '',
    'Vous pouvez consulter le détail et agir (blocage, réactivation) depuis l’administration : Refus du harness.',
    '',
    `L’équipe ${siteName}`,
  ].join('\n');
  const html = [
    '<p>Bonjour,</p>',
    `<p>Le compte <strong>${escapeHtml(userName)}</strong> (${escapeHtml(userEmail)}) a dépassé le seuil de refus du harness de modification (${opts.refusals} refus) et est passé en statut « Averti ».</p>`,
    `<p><strong>Cet avertissement est le dernier :</strong> ${escapeHtml(consequence)}</p>`,
    `<p>${escapeHtml(expiryLine)}</p>`,
    '<p>Vous pouvez consulter le détail et agir (blocage, réactivation) depuis l’administration : <strong>Refus du harness</strong>.</p>',
    `<p>L’équipe ${escapeHtml(siteName)}</p>`,
  ].join('\n');
  return { subject, text, html };
}

/**
 * Compose l'e-mail de relance du sondage d'acceptation (B4, phase 3) — pur, testable.
 * Envoyé une seule fois par remise sans verdict (`deliveries.reminded_at`), `days` jours
 * après la remise : l'utilisateur est invité à indiquer si son document a été accepté
 * par l'administration (2 clics depuis son compte).
 */
export function buildAcceptanceReminderMail(opts: {
  userName: string;
  userEmail: string;
  siteName: string;
  docTitle: string;
  typeName?: string;
  days: number;
}): { to: string; subject: string; text: string; html: string } {
  const { userName, userEmail, siteName, docTitle } = opts;
  const days = Math.max(1, Math.floor(opts.days));
  const typeLine = opts.typeName ? ` (${opts.typeName})` : '';
  const subject = `Votre document « ${docTitle} » a-t-il été accepté ?`;
  const text = [
    `Bonjour ${userName},`,
    '',
    `Il y a ${days} jour${days > 1 ? 's' : ''}, vous avez délivré le document « ${docTitle} »${typeLine}. A-t-il été accepté par l'administration ?`,
    '',
    'Votre réponse prend moins d’une minute :',
    '- Connectez-vous à votre compte et ouvrez le document concerné ;',
    '- Indiquez si oui ou non, et le motif en cas de refus.',
    '',
    'Votre retour nous permet d’améliorer la conformité de nos documents pour vous et tous les utilisateurs.',
    '',
    'Merci de votre confiance.',
    `L’équipe ${siteName}`,
  ].join('\n');
  const html = [
    `<p>Bonjour <strong>${escapeHtml(userName)}</strong>,</p>`,
    `<p>Il y a ${days} jour${days > 1 ? 's' : ''}, vous avez délivré le document « <strong>${escapeHtml(docTitle)}</strong> »${escapeHtml(typeLine)}. A-t-il été accepté par l'administration ?</p>`,
    '<p><strong>Votre réponse prend moins d’une minute :</strong></p>',
    '<ul>',
    '<li>Connectez-vous à votre compte et ouvrez le document concerné ;</li>',
    '<li>Indiquez si oui ou non, et le motif en cas de refus.</li>',
    '</ul>',
    '<p>Votre retour nous permet d’améliorer la conformité de nos documents pour vous et tous les utilisateurs.</p>',
    `<p>Merci de votre confiance.<br>L’équipe ${escapeHtml(siteName)}</p>`,
  ].join('\n');
  return { to: userEmail, subject, text, html };
}

/** Envoie l'e-mail de relance du sondage (ne lève jamais : les échecs sont journalisés par l'appelant). */
export function sendAcceptanceReminderEmail(opts: {
  userName: string;
  userEmail: string;
  siteName: string;
  docTitle: string;
  typeName?: string;
  days: number;
}): Promise<SentMail> {
  const mail = buildAcceptanceReminderMail(opts);
  return sendMail(mail);
}

/** Compose l'e-mail d'alerte admin « délai de grâce proche de l'expiration » (pur, testable). */
export function buildAdminGraceExpiryMail(opts: {
  siteName: string;
  userName: string;
  userEmail: string;
  graceExpiresAt: string;
  daysLeft: number;
}): { subject: string; text: string; html: string } {
  const { siteName, userName, userEmail } = opts;
  const subject = `Alerte : le délai de grâce de ${userName} expire bientôt`;
  const text = [
    'Bonjour,',
    '',
    `Le délai de grâce du compte « ${userName} » (${userEmail}), passé en statut « Averti », expire le ${formatFrenchDate(opts.graceExpiresAt)} (dans ${opts.daysLeft} j).`,
    '',
    'Après cette date, l’avertissement devient caduc et le cycle de sanctions repart de zéro au prochain refus.',
    '',
    'Vous pouvez consulter le détail et agir (blocage, réactivation) depuis l’administration : Refus du harness.',
    '',
    `L’équipe ${siteName}`,
  ].join('\n');
  const html = [
    '<p>Bonjour,</p>',
    `<p>Le délai de grâce du compte <strong>${escapeHtml(userName)}</strong> (${escapeHtml(userEmail)}), passé en statut « Averti », expire le <strong>${formatFrenchDate(opts.graceExpiresAt)}</strong> (dans ${opts.daysLeft} j).</p>`,
    '<p>Après cette date, l’avertissement devient caduc et le cycle de sanctions repart de zéro au prochain refus.</p>',
    '<p>Vous pouvez consulter le détail et agir (blocage, réactivation) depuis l’administration : <strong>Refus du harness</strong>.</p>',
    `<p>L’équipe ${escapeHtml(siteName)}</p>`,
  ].join('\n');
  return { subject, text, html };
}

function formatFrenchDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
