import nodemailer from 'nodemailer';
import { getSetting } from './settings.js';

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

export function getMailConfig(): MailConfig {
  return {
    enabled: getSetting('mail_enabled') === '1',
    host: getSetting('smtp_host') ?? '',
    port: Number(getSetting('smtp_port') ?? 587),
    user: getSetting('smtp_user') ?? '',
    pass: getSetting('smtp_pass') ?? '',
    from: getSetting('smtp_from') ?? '',
  };
}

export function isMailConfigured(): boolean {
  const cfg = getMailConfig();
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
  const cfg = getMailConfig();
  if (!isMailConfigured()) {
    console.log(`[mail:dev] À : ${opts.to}\nSujet : ${opts.subject}\n${opts.text}`);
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

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
