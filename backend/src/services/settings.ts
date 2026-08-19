import { db } from '../db.js';
import { encrypt, decrypt } from './crypto.js';
import type { Currency, Settings } from '../types.js';

// Clés dont la valeur est chiffrée au repos (AES-256-GCM).
const SENSITIVE_KEYS = ['smtp_pass', 'kpay_password', 'kpay_webhook_secret'];

const DEFAULTS: Record<string, string> = {
  site_name: 'AfroDocs',
  site_tagline: 'Vos documents administratifs rédigés par IA, adaptés aux réalités africaines.',
  currency: 'XOF',
  registration_bonus_credits: '10',
  min_credits_for_generation: '1',
  rework_refusal_block_threshold: '0',
  rework_refusal_grace_refusals: '2',
  rework_refusal_grace_days: '7',
  rework_refusal_grace_alert_days: '2',
  conformity_autofix: '1',
  acceptance_reminder_days: '7',
  mail_enabled: '0',
  smtp_host: '',
  smtp_port: '587',
  smtp_user: '',
  smtp_pass: '',
  smtp_from: '',
  default_provider_id: '1',
  default_writer_agent_id: '1',
  default_reviewer_agent_id: '2',
  pricing_tiers: JSON.stringify([
    { min_credits: 0, unit_price: 0.15 },
    { min_credits: 100, unit_price: 0.12 },
    { min_credits: 500, unit_price: 0.09 },
  ]),
};

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  if (row) return SENSITIVE_KEYS.includes(key) ? decrypt(row.value) : row.value;
  if (key in DEFAULTS) return DEFAULTS[key];
  return null;
}

export function setSetting(key: string, value: string) {
  const stored = SENSITIVE_KEYS.includes(key) ? encrypt(value) : value;
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, stored);
}

export function getCurrency(code: string): Currency | null {
  const row = db.prepare('SELECT * FROM currencies WHERE code = ?').get(code) as Currency | undefined;
  if (!row) return null;
  return { ...row, is_active: Boolean(row.is_active) };
}

export function listCurrencies(activeOnly = false): Currency[] {
  const rows = db
    .prepare(activeOnly ? 'SELECT * FROM currencies WHERE is_active = 1 ORDER BY name' : 'SELECT * FROM currencies ORDER BY name')
    .all() as Currency[];
  return rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) }));
}

export function getSettings(): Settings {
  const currencyCode = getSetting('currency') ?? 'XOF';
  return {
    site_name: getSetting('site_name') ?? '',
    site_tagline: getSetting('site_tagline') ?? '',
    default_provider_id: toNullableInt(getSetting('default_provider_id')),
    default_writer_agent_id: toNullableInt(getSetting('default_writer_agent_id')),
    default_reviewer_agent_id: toNullableInt(getSetting('default_reviewer_agent_id')),
    registration_bonus_credits: toFloat(getSetting('registration_bonus_credits')),
    min_credits_for_generation: toFloat(getSetting('min_credits_for_generation')),
    rework_refusal_block_threshold: toFloat(getSetting('rework_refusal_block_threshold')),
    rework_refusal_grace_refusals: toFloat(getSetting('rework_refusal_grace_refusals')),
    rework_refusal_grace_days: toFloat(getSetting('rework_refusal_grace_days')),
    rework_refusal_grace_alert_days: toFloat(getSetting('rework_refusal_grace_alert_days')),
    conformity_autofix: getSetting('conformity_autofix') === '1',
    acceptance_reminder_days: toFloat(getSetting('acceptance_reminder_days')),
    mail_enabled: getSetting('mail_enabled') === '1',
    smtp_host: getSetting('smtp_host') ?? '',
    smtp_port: toFloat(getSetting('smtp_port')) || 587,
    smtp_user: getSetting('smtp_user') ?? '',
    // smtp_pass : volontairement absent (écriture seule, jamais renvoyé)
    smtp_from: getSetting('smtp_from') ?? '',
    currency: currencyCode,
    currency_info: getCurrency(currencyCode),
    pricing_tiers: parseTiers(getSetting('pricing_tiers')),
  };
}

function toNullableInt(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toFloat(v: string | null): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function parseTiers(v: string | null): { min_credits: number; unit_price: number }[] {
  try {
    const parsed = JSON.parse(v ?? '[]');
    if (Array.isArray(parsed)) return parsed;
  } catch {
    /* ignore */
  }
  return DEFAULTS.pricing_tiers ? JSON.parse(DEFAULTS.pricing_tiers) : [];
}

export function tieredUnitPrice(tiers: { min_credits: number; unit_price: number }[], credits: number): number {
  let price = tiers.length ? tiers[0].unit_price : 0.15;
  for (const tier of tiers) {
    if (credits >= tier.min_credits) price = tier.unit_price;
    else break;
  }
  return price;
}
