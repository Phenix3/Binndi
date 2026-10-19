import { db } from '../db.js';
import { encrypt, decrypt } from './crypto.js';
import type { Currency, Settings } from '../types.js';
import { settings, currencies } from '../schema.js';
import { eq, desc, asc } from 'drizzle-orm';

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

export async function getSetting(key: string): Promise<string | null> {
  const row = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key)).limit(1);
  if (row[0]) return SENSITIVE_KEYS.includes(key) ? decrypt(row[0].value) : row[0].value;
  if (key in DEFAULTS) return DEFAULTS[key];
  return null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const stored = SENSITIVE_KEYS.includes(key) ? encrypt(value) : value;
  await db.insert(settings).values({ key, value: stored }).onConflictDoUpdate({
    target: settings.key,
    set: { value: stored },
  });
}

export async function getCurrency(code: string): Promise<Currency | null> {
  const row = await db.select().from(currencies).where(eq(currencies.code, code)).limit(1);
  if (!row[0]) return null;
  return { ...row[0], is_active: Boolean(row[0].is_active), position: row[0].position as Currency['position'] };
}

export async function listCurrencies(activeOnly = false): Promise<Currency[]> {
  const query = db.select().from(currencies);
  const rows = activeOnly
    ? await query.where(eq(currencies.is_active, true)).orderBy(asc(currencies.name))
    : await query.orderBy(asc(currencies.name));
  return rows.map((r) => ({ ...r, is_active: Boolean(r.is_active), position: r.position as Currency['position'] }));
}

export async function getSettings(): Promise<Settings> {
  const currencyCode = (await getSetting('currency')) ?? 'XOF';
  return {
    site_name: (await getSetting('site_name')) ?? '',
    site_tagline: (await getSetting('site_tagline')) ?? '',
    default_provider_id: toNullableInt(await getSetting('default_provider_id')),
    default_writer_agent_id: toNullableInt(await getSetting('default_writer_agent_id')),
    default_reviewer_agent_id: toNullableInt(await getSetting('default_reviewer_agent_id')),
    registration_bonus_credits: toFloat(await getSetting('registration_bonus_credits')),
    min_credits_for_generation: toFloat(await getSetting('min_credits_for_generation')),
    rework_refusal_block_threshold: toFloat(await getSetting('rework_refusal_block_threshold')),
    rework_refusal_grace_refusals: toFloat(await getSetting('rework_refusal_grace_refusals')),
    rework_refusal_grace_days: toFloat(await getSetting('rework_refusal_grace_days')),
    rework_refusal_grace_alert_days: toFloat(await getSetting('rework_refusal_grace_alert_days')),
    conformity_autofix: (await getSetting('conformity_autofix')) === '1',
    acceptance_reminder_days: toFloat(await getSetting('acceptance_reminder_days')),
    mail_enabled: (await getSetting('mail_enabled')) === '1',
    smtp_host: (await getSetting('smtp_host')) ?? '',
    smtp_port: toFloat(await getSetting('smtp_port')) || 587,
    smtp_user: (await getSetting('smtp_user')) ?? '',
    // smtp_pass : volontairement absent (écriture seule, jamais renvoyé)
    smtp_from: (await getSetting('smtp_from')) ?? '',
    currency: currencyCode,
    currency_info: await getCurrency(currencyCode),
    pricing_tiers: parseTiers(await getSetting('pricing_tiers')),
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
