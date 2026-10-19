import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { acceptanceStats, recentRejections } from '../services/acceptance.js';
import { rejectionInsights, applyVariantSuggestion, EnrichmentError } from '../services/enrichment.js';
import { setSetting, getSettings, getSetting, listCurrencies } from '../services/settings.js';
import { isMailConfigured, sendMail } from '../services/mailer.js';
import { listAvailableModels } from '../services/ai.js';
import { REGIONS } from '../data/countries.js';
import { normalizeTemplateConfig } from '../services/templateConfig.js';
import { graceExpiresAt, sanctionStatus } from '../services/sanctions.js';
import { listNotifications, unreadNotificationsCount, markNotificationRead, markAllNotificationsRead } from '../services/notifications.js';
import { INSTITUTION_KINDS, normalizeFormatVariant } from '../services/conformity.js';
import { listPaymentOrders, getPaymentStats, getKpaySettings, expirePendingPayments } from '../services/payment.js';
import { encrypt, decrypt } from '../services/crypto.js';
import { logAudit, extractIp } from '../services/audit.js';
import type { FieldConfig, Agent, Currency, InstitutionKind } from '../types.js';
import { documentTypes, agents, providers, creditPackages, currencies, docFormatVariants, reworkRefusals, users, notifications, deliveries, documents, transactions, paymentOrders, auditLogs } from '../schema.js';
import { eq, and, sql, desc, or, isNotNull, gte, lte, ilike, isNull, type SQL } from 'drizzle-orm';

const router = Router();
router.use(requireAuth, requireAdmin);

// ---------- Helpers ----------

function parseDocType(row: Record<string, unknown>) {
  return {
    ...row,
    regions: typeof row.regions === 'string' ? JSON.parse(row.regions) : row.regions,
    countries: typeof row.countries === 'string' ? JSON.parse(row.countries) : row.countries,
    fields: typeof row.fields === 'string' ? JSON.parse(row.fields) : row.fields,
    template_config: normalizeTemplateConfig(typeof row.template_config === 'string' ? JSON.parse(row.template_config ?? '{}') : row.template_config ?? {}, String(row.template ?? 'letter')),
  };
}

const fieldSchema = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(['text', 'textarea', 'select', 'date', 'number']),
  required: z.boolean().optional().default(false),
  placeholder: z.string().optional(),
  help: z.string().optional(),
  options: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
  default: z.string().optional(),
});

const templateConfigSchema = z.object({
  font: z.object({
    family: z.enum(['serif', 'sans']).optional(),
    size: z.number().min(8).max(24).optional(),
    line_height: z.number().min(1).max(2.5).optional(),
  }).optional(),
  block_order: z.array(z.enum(['sender', 'recipient', 'date', 'subject', 'body', 'closing', 'signature'])).optional(),
  margins_mm: z.object({
    top: z.number().min(5).max(60).optional(),
    bottom: z.number().min(5).max(60).optional(),
    left: z.number().min(5).max(60).optional(),
    right: z.number().min(5).max(60).optional(),
  }).optional(),
});

const docTypeSchema = z.object({
  name: z.string().min(2),
  slug: z.string().min(2).regex(/^[a-z0-9-]+$/, 'Slug invalide (minuscules, chiffres, tirets)'),
  description: z.string().default(''),
  category: z.string().default('Administratif'),
  icon: z.string().default('📄'),
  regions: z.array(z.string()).default([]),
  countries: z.array(z.string()).default([]),
  credits_cost: z.number().min(0).default(3),
  fields: z.array(fieldSchema).default([]),
  system_prompt: z.string().default(''),
  output_format: z.enum(['markdown', 'plain']).default('markdown'),
  template: z.enum(['letter', 'generic']).default('letter'),
  template_config: templateConfigSchema.optional(),
  language: z.enum(['fr', 'en']).default('fr'),
  writer_agent_id: z.number().int().nullable().optional(),
  reviewer_agent_id: z.number().int().nullable().optional(),
  localizer_agent_id: z.number().int().nullable().optional(),
  is_active: z.boolean().optional().default(true),
});

// ---------- Document types ----------
router.get('/document-types', async (_req: Request, res: Response) => {
  const rows = await db.select().from(documentTypes).orderBy(desc(documentTypes.id));
  res.json({ document_types: rows.map(parseDocType) });
});

router.post('/document-types', async (req: Request, res: Response) => {
  const parsed = docTypeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const d = parsed.data;
  const existing = await db.select({ id: documentTypes.id }).from(documentTypes).where(eq(documentTypes.slug, d.slug)).limit(1);
  if (existing[0]) return res.status(409).json({ error: 'Ce slug existe déjà' });
  const insertResult = await db.insert(documentTypes).values({
    name: d.name,
    slug: d.slug,
    description: d.description,
    category: d.category,
    icon: d.icon,
    regions: JSON.stringify(d.regions),
    countries: JSON.stringify(d.countries),
    credits_cost: d.credits_cost,
    fields: JSON.stringify(d.fields),
    system_prompt: d.system_prompt,
    output_format: d.output_format,
    template: d.template,
    template_config: JSON.stringify(normalizeTemplateConfig(d.template_config, d.template)),
    language: d.language,
    writer_agent_id: d.writer_agent_id ?? null,
    reviewer_agent_id: d.reviewer_agent_id ?? null,
    localizer_agent_id: d.localizer_agent_id ?? null,
    is_active: d.is_active,
  }).returning({ id: documentTypes.id });
  const row = await db.select().from(documentTypes).where(eq(documentTypes.id, insertResult[0].id)).limit(1);
  res.status(201).json({ document_type: parseDocType(row[0]) });
});

router.patch('/document-types/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db.select().from(documentTypes).where(eq(documentTypes.id, id)).limit(1);
  if (!existing[0]) return res.status(404).json({ error: 'Introuvable' });
  const current = existing[0];
  const parsed = docTypeSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const d = parsed.data;

  const merged = {
    name: d.name ?? current.name,
    slug: d.slug ?? current.slug,
    description: d.description ?? current.description,
    category: d.category ?? current.category,
    icon: d.icon ?? current.icon,
    regions: d.regions ?? (typeof current.regions === 'string' ? JSON.parse(current.regions) : current.regions),
    countries: d.countries ?? (typeof current.countries === 'string' ? JSON.parse(current.countries) : current.countries),
    credits_cost: d.credits_cost ?? current.credits_cost,
    fields: d.fields ?? (typeof current.fields === 'string' ? JSON.parse(current.fields) : current.fields),
    system_prompt: d.system_prompt ?? current.system_prompt,
    output_format: d.output_format ?? current.output_format,
    template: d.template ?? current.template,
    template_config: normalizeTemplateConfig(
      d.template_config ?? (typeof current.template_config === 'string' ? JSON.parse(current.template_config ?? '{}') : current.template_config ?? {}),
      d.template ?? String(current.template ?? 'letter')
    ),
    language: d.language ?? current.language,
    writer_agent_id: d.writer_agent_id ?? current.writer_agent_id,
    reviewer_agent_id: d.reviewer_agent_id ?? current.reviewer_agent_id,
    localizer_agent_id: d.localizer_agent_id ?? current.localizer_agent_id,
    is_active: d.is_active ?? current.is_active,
  };
  await db.update(documentTypes).set({
    name: merged.name,
    slug: merged.slug,
    description: merged.description,
    category: merged.category,
    icon: merged.icon,
    regions: JSON.stringify(merged.regions),
    countries: JSON.stringify(merged.countries),
    credits_cost: merged.credits_cost,
    fields: JSON.stringify(merged.fields),
    system_prompt: merged.system_prompt,
    output_format: merged.output_format,
    template: merged.template,
    template_config: JSON.stringify(merged.template_config),
    language: merged.language,
    writer_agent_id: merged.writer_agent_id ?? null,
    reviewer_agent_id: merged.reviewer_agent_id ?? null,
    localizer_agent_id: merged.localizer_agent_id ?? null,
    is_active: merged.is_active,
  }).where(eq(documentTypes.id, id));
  const row = await db.select().from(documentTypes).where(eq(documentTypes.id, id)).limit(1);
  res.json({ document_type: parseDocType(row[0]) });
});

// ---------- Agents ----------
const agentSchema = z.object({
  name: z.string().min(2),
  slug: z.string().min(2).regex(/^[a-z0-9-]+$/),
  description: z.string().default(''),
  role: z.enum(['writer', 'reviewer', 'localizer']).default('writer'),
  system_prompt: z.string().min(20, 'Le prompt système doit être descriptif (au moins 20 caractères)'),
  provider_id: z.number().int().nullable().optional(),
  model: z.string().nullable().optional(),
  temperature: z.number().min(0).max(2).default(0.7),
  max_tokens: z.number().int().min(128).max(32000).default(2048),
  is_active: z.boolean().optional().default(true),
});

router.get('/agents', async (_req: Request, res: Response) => {
  const rows = await db.select({
    id: agents.id,
    name: agents.name,
    slug: agents.slug,
    description: agents.description,
    role: agents.role,
    system_prompt: agents.system_prompt,
    provider_id: agents.provider_id,
    model: agents.model,
    temperature: agents.temperature,
    max_tokens: agents.max_tokens,
    is_active: agents.is_active,
    created_at: agents.created_at,
    provider_name: providers.name,
    provider_type: providers.type,
    provider_default_model: providers.default_model,
  }).from(agents).leftJoin(providers, eq(providers.id, agents.provider_id)).orderBy(desc(agents.id));
  res.json({ agents: rows });
});

router.post('/agents', async (req: Request, res: Response) => {
  const parsed = agentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const a = parsed.data;
  const existing = await db.select({ id: agents.id }).from(agents).where(eq(agents.slug, a.slug)).limit(1);
  if (existing[0]) return res.status(409).json({ error: 'Ce slug existe déjà' });
  const insertResult = await db.insert(agents).values({
    name: a.name,
    slug: a.slug,
    description: a.description,
    role: a.role,
    system_prompt: a.system_prompt,
    provider_id: a.provider_id ?? null,
    model: a.model ?? null,
    temperature: a.temperature,
    max_tokens: a.max_tokens,
    is_active: a.is_active,
  }).returning({ id: agents.id });
  const row = await db.select().from(agents).where(eq(agents.id, insertResult[0].id)).limit(1);
  res.status(201).json({ agent: row[0] });
});

router.patch('/agents/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = await db.select().from(agents).where(eq(agents.id, id)).limit(1);
  if (!current[0]) return res.status(404).json({ error: 'Agent introuvable' });
  const parsed = agentSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const a = parsed.data;
  await db.update(agents).set({
    name: a.name ?? current[0].name,
    slug: a.slug ?? current[0].slug,
    description: a.description ?? current[0].description,
    role: a.role ?? current[0].role,
    system_prompt: a.system_prompt ?? current[0].system_prompt,
    provider_id: a.provider_id ?? current[0].provider_id,
    model: a.model ?? current[0].model,
    temperature: a.temperature ?? current[0].temperature,
    max_tokens: a.max_tokens ?? current[0].max_tokens,
    is_active: a.is_active !== undefined ? (a.is_active) : current[0].is_active,
  }).where(eq(agents.id, id));
  const row = await db.select().from(agents).where(eq(agents.id, id)).limit(1);
  res.json({ agent: row[0] });
});

// ---------- Providers ----------
const providerSchema = z.object({
  name: z.string().min(2),
  type: z.enum(['openai', 'anthropic']),
  base_url: z.string().url().nullable().optional(),
  api_key: z.string().default(''),
  default_model: z.string().min(1),
  is_active: z.boolean().optional().default(false),
});

router.get('/providers', async (_req: Request, res: Response) => {
  const rows = await db.select({
    id: providers.id,
    name: providers.name,
    type: providers.type,
    base_url: providers.base_url,
    default_model: providers.default_model,
    is_active: providers.is_active,
    created_at: providers.created_at,
    api_key: providers.api_key,
  }).from(providers).orderBy(providers.id);
  // Ne jamais renvoyer la clé — indiquer si elle existe
  const providersList = rows.map((r) => ({
    id: r.id, name: r.name, type: r.type, base_url: r.base_url,
    default_model: r.default_model, is_active: r.is_active, created_at: r.created_at,
    has_key: r.api_key !== '' && r.api_key !== null,
  }));
  res.json({ providers: providersList, model_suggestions: { openai: listAvailableModels('openai'), anthropic: listAvailableModels('anthropic') } });
});

router.post('/providers', async (req: Request, res: Response) => {
  const parsed = providerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const p = parsed.data;
  const insertResult = await db.insert(providers).values({
    name: p.name,
    type: p.type,
    base_url: p.base_url ?? null,
    api_key: encrypt(p.api_key),
    default_model: p.default_model,
    is_active: p.is_active,
  }).returning({ id: providers.id });
  const row = await db.select({ id: providers.id, name: providers.name, type: providers.type, base_url: providers.base_url, default_model: providers.default_model, is_active: providers.is_active, created_at: providers.created_at }).from(providers).where(eq(providers.id, insertResult[0].id)).limit(1);
  res.status(201).json({ provider: row[0] });
});

router.patch('/providers/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = await db.select().from(providers).where(eq(providers.id, id)).limit(1);
  if (!current[0]) return res.status(404).json({ error: 'Fournisseur introuvable' });
  const parsed = providerSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const p = parsed.data;
  // Chiffrer la clé si fournie et non vide ; conserver l'ancienne sinon
  const apiKey = p.api_key !== undefined && p.api_key !== '' ? encrypt(p.api_key) : current[0].api_key;
  await db.update(providers).set({
    name: p.name ?? current[0].name,
    type: p.type ?? current[0].type,
    base_url: p.base_url !== undefined ? p.base_url : current[0].base_url,
    api_key: apiKey,
    default_model: p.default_model ?? current[0].default_model,
    is_active: p.is_active !== undefined ? (p.is_active) : current[0].is_active,
  }).where(eq(providers.id, id));
  const row = await db.select({ id: providers.id, name: providers.name, type: providers.type, base_url: providers.base_url, default_model: providers.default_model, is_active: providers.is_active, created_at: providers.created_at }).from(providers).where(eq(providers.id, id)).limit(1);
  res.json({ provider: row[0] });
});

// ---------- Credit packages ----------
const packageSchema = z.object({
  name: z.string().min(2),
  description: z.string().default(''),
  credits: z.number().min(1),
  price: z.number().min(0),
  badge: z.string().nullable().optional(),
  is_active: z.boolean().optional().default(true),
});

router.get('/packages', async (_req: Request, res: Response) => {
  const rows = await db.select().from(creditPackages).orderBy(creditPackages.credits);
  res.json({ packages: rows });
});

router.post('/packages', async (req: Request, res: Response) => {
  const parsed = packageSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const p = parsed.data;
  const insertResult = await db.insert(creditPackages).values({
    name: p.name,
    description: p.description,
    credits: p.credits,
    price: p.price,
    badge: p.badge ?? null,
    is_active: p.is_active,
  }).returning({ id: creditPackages.id });
  const row = await db.select().from(creditPackages).where(eq(creditPackages.id, insertResult[0].id)).limit(1);
  res.status(201).json({ package: row[0] });
});

router.patch('/packages/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = await db.select().from(creditPackages).where(eq(creditPackages.id, id)).limit(1);
  if (!current[0]) return res.status(404).json({ error: 'Package introuvable' });
  const parsed = packageSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const p = parsed.data;
  await db.update(creditPackages).set({
    name: p.name ?? current[0].name,
    description: p.description ?? current[0].description,
    credits: p.credits ?? current[0].credits,
    price: p.price ?? current[0].price,
    badge: p.badge !== undefined ? p.badge : current[0].badge,
    is_active: p.is_active !== undefined ? (p.is_active) : current[0].is_active,
  }).where(eq(creditPackages.id, id));
  const row = await db.select().from(creditPackages).where(eq(creditPackages.id, id)).limit(1);
  res.json({ package: row[0] });
});

// ---------- Currencies ----------
const currencySchema = z.object({
  code: z.string().min(3).max(8).transform((s) => s.toUpperCase()),
  name: z.string().min(2),
  symbol: z.string().min(1).max(12),
  position: z.enum(['before', 'after']).default('before'),
  decimal_digits: z.number().int().min(0).max(4).default(2),
  is_active: z.boolean().optional().default(true),
});

router.get('/currencies', async (_req: Request, res: Response) => {
  res.json({ currencies: await listCurrencies() });
});

router.post('/currencies', async (req: Request, res: Response) => {
  const parsed = currencySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const c = parsed.data;
  const existing = await db.select({ code: currencies.code }).from(currencies).where(eq(currencies.code, c.code)).limit(1);
  if (existing[0]) return res.status(409).json({ error: 'Ce code de devise existe déjà' });
  const insertResult = await db.insert(currencies).values({
    code: c.code,
    name: c.name,
    symbol: c.symbol,
    position: c.position,
    decimal_digits: c.decimal_digits,
    is_active: c.is_active,
  });
  const row = await db.select().from(currencies).where(eq(currencies.code, c.code)).limit(1);
  res.status(201).json({ currency: { ...row[0], is_active: Boolean(row[0].is_active) } });
});

router.patch('/currencies/:code', async (req: Request, res: Response) => {
  const code = String(req.params.code).toUpperCase();
  const current = await db.select().from(currencies).where(eq(currencies.code, code)).limit(1);
  if (!current[0]) return res.status(404).json({ error: 'Devise introuvable' });
  const parsed = currencySchema.omit({ code: true }).partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const c = parsed.data;
  await db.update(currencies).set({
    name: c.name ?? current[0].name,
    symbol: c.symbol ?? current[0].symbol,
    position: c.position ?? current[0].position,
    decimal_digits: c.decimal_digits ?? current[0].decimal_digits,
    is_active: c.is_active !== undefined ? (c.is_active) : current[0].is_active,
  }).where(eq(currencies.code, code));
  const row = await db.select().from(currencies).where(eq(currencies.code, code)).limit(1);
  res.json({ currency: { ...row[0], is_active: Boolean(row[0].is_active) } });
});

// ---------- Settings ----------
router.get('/settings', async (_req: Request, res: Response) => {
  const settings = await getSettings();
  res.json({ settings, regions: REGIONS, currencies: await listCurrencies() });
});

router.patch('/settings', async (req: Request, res: Response) => {
  const parsed = z.object({
    site_name: z.string().min(2).optional(),
    site_tagline: z.string().optional(),
    currency: z.string().min(3).max(8).optional(),
    registration_bonus_credits: z.number().min(0).optional(),
    min_credits_for_generation: z.number().min(0).optional(),
    rework_refusal_block_threshold: z.number().int().min(0).max(100000).optional(),
    rework_refusal_grace_refusals: z.number().int().min(0).max(100000).optional(),
    rework_refusal_grace_days: z.number().int().min(0).max(3650).optional(),
    rework_refusal_grace_alert_days: z.number().int().min(0).max(3650).optional(),
    conformity_autofix: z.boolean().optional(),
    acceptance_reminder_days: z.number().int().min(0).max(3650).optional(),
    mail_enabled: z.boolean().optional(),
    smtp_host: z.string().max(255).optional(),
    smtp_port: z.number().int().min(1).max(65535).optional(),
    smtp_user: z.string().max(255).optional(),
    smtp_pass: z.string().max(255).optional(),
    smtp_from: z.string().max(255).optional(),
    default_provider_id: z.number().int().nullable().optional(),
    default_writer_agent_id: z.number().int().nullable().optional(),
    default_reviewer_agent_id: z.number().int().nullable().optional(),
    pricing_tiers: z.array(z.object({ min_credits: z.number().min(0), unit_price: z.number().min(0) })).optional(),
    // K-PAY settings
    payment_mode: z.enum(['sandbox', 'live']).optional(),
    kpay_enabled: z.boolean().optional(),
    kpay_api_key: z.string().max(255).optional(),
    kpay_username: z.string().max(255).optional(),
    kpay_password: z.string().max(255).optional(),
    kpay_retailer_id: z.string().max(255).optional(),
    kpay_webhook_secret: z.string().max(255).optional(),
    kpay_default_provider: z.string().max(50).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const s = parsed.data;
  if (s.site_name !== undefined) await setSetting('site_name', s.site_name);
  if (s.site_tagline !== undefined) await setSetting('site_tagline', s.site_tagline);
  if (s.currency !== undefined) {
    const currencyExists = await db.select({ code: currencies.code }).from(currencies).where(eq(currencies.code, s.currency.toUpperCase())).limit(1);
    if (!currencyExists[0]) {
      return res.status(400).json({ error: 'Code de devise inconnu. Ajoutez d’abord la devise dans « Devises ».' });
    }
    await setSetting('currency', s.currency.toUpperCase());
  }
  if (s.registration_bonus_credits !== undefined) await setSetting('registration_bonus_credits', String(s.registration_bonus_credits));
  if (s.min_credits_for_generation !== undefined) await setSetting('min_credits_for_generation', String(s.min_credits_for_generation));
  if (s.rework_refusal_block_threshold !== undefined) await setSetting('rework_refusal_block_threshold', String(s.rework_refusal_block_threshold));
  if (s.rework_refusal_grace_refusals !== undefined) await setSetting('rework_refusal_grace_refusals', String(s.rework_refusal_grace_refusals));
  if (s.rework_refusal_grace_days !== undefined) await setSetting('rework_refusal_grace_days', String(s.rework_refusal_grace_days));
  if (s.rework_refusal_grace_alert_days !== undefined) await setSetting('rework_refusal_grace_alert_days', String(s.rework_refusal_grace_alert_days));
  if (s.conformity_autofix !== undefined) await setSetting('conformity_autofix', s.conformity_autofix ? '1' : '0');
  if (s.acceptance_reminder_days !== undefined) await setSetting('acceptance_reminder_days', String(s.acceptance_reminder_days));
  if (s.mail_enabled !== undefined) await setSetting('mail_enabled', s.mail_enabled ? '1' : '0');
  if (s.smtp_host !== undefined) await setSetting('smtp_host', s.smtp_host);
  if (s.smtp_port !== undefined) await setSetting('smtp_port', String(s.smtp_port));
  if (s.smtp_user !== undefined) await setSetting('smtp_user', s.smtp_user);
  // Mot de passe SMTP : écriture seule — une valeur vide conserve le mot de passe actuel.
  if (s.smtp_pass !== undefined && s.smtp_pass !== '') await setSetting('smtp_pass', s.smtp_pass);
  if (s.smtp_from !== undefined) await setSetting('smtp_from', s.smtp_from);
  if (s.default_provider_id !== undefined) await setSetting('default_provider_id', String(s.default_provider_id ?? ''));
  if (s.default_writer_agent_id !== undefined) await setSetting('default_writer_agent_id', String(s.default_writer_agent_id ?? ''));
  if (s.default_reviewer_agent_id !== undefined) await setSetting('default_reviewer_agent_id', String(s.default_reviewer_agent_id ?? ''));
  if (s.pricing_tiers !== undefined) await setSetting('pricing_tiers', JSON.stringify(s.pricing_tiers));
  // K-PAY settings
  if (s.payment_mode !== undefined) await setSetting('payment_mode', s.payment_mode);
  if (s.kpay_enabled !== undefined) await setSetting('kpay_enabled', s.kpay_enabled ? '1' : '0');
  if (s.kpay_api_key !== undefined && s.kpay_api_key !== '') await setSetting('kpay_api_key', s.kpay_api_key);
  if (s.kpay_username !== undefined && s.kpay_username !== '') await setSetting('kpay_username', s.kpay_username);
  if (s.kpay_password !== undefined && s.kpay_password !== '') await setSetting('kpay_password', s.kpay_password);
  if (s.kpay_retailer_id !== undefined && s.kpay_retailer_id !== '') await setSetting('kpay_retailer_id', s.kpay_retailer_id);
  if (s.kpay_webhook_secret !== undefined && s.kpay_webhook_secret !== '') await setSetting('kpay_webhook_secret', s.kpay_webhook_secret);
  if (s.kpay_default_provider !== undefined) await setSetting('kpay_default_provider', s.kpay_default_provider);

  // Audit logging (Phase 2) : trace de la mise à jour des réglages.
  const adminId = (req as Request & { userId: number }).userId;
  const changedKeys = Object.keys(s).filter((k) => (s as Record<string, unknown>)[k] !== undefined);
  await logAudit({ userId: adminId, action: 'settings.update', targetType: 'settings', targetId: null, details: { keys: changedKeys }, ipAddress: extractIp(req) });

  res.json({ settings: await getSettings() });
});

// ---------- Variants de format institutionnel (conformité documentaire) ----------
function parseFormatVariantRow(row: Record<string, unknown>) {
  let spec: unknown = {};
  try {
    spec = JSON.parse(String(row.spec));
  } catch {
    /* spec corrompue → défauts */
  }
  return {
    ...row,
    spec: normalizeFormatVariant(spec),
    verified: Boolean(row.verified),
    is_active: Boolean(row.is_active),
  };
}

const formatVariantSchema = z.object({
  document_type_id: z.number().int().positive(),
  country: z.string().max(60).nullable().optional(),
  region: z.string().max(40).nullable().optional(),
  institution_kind: z.enum(INSTITUTION_KINDS as [InstitutionKind, ...InstitutionKind[]]).default('generic'),
  spec: z.object({
    recipient: z.string().max(500).optional(),
    closing: z.string().max(1000).optional(),
    closing_register: z.string().max(100).optional(),
    required_mentions: z.array(z.string().max(300)).max(20).optional(),
    attachments: z.array(z.string().max(300)).max(20).optional(),
    subject_prefix: z.string().max(50).optional(),
    content_overrides: z.record(z.unknown()).optional(),
  }).default({}),
  verified: z.boolean().optional().default(false),
  source_url: z.string().url().nullable().optional(),
  notes: z.string().max(2000).optional().default(''),
  is_active: z.boolean().optional().default(true),
});

router.get('/format-variants', async (req: Request, res: Response) => {
  const docTypeId = req.query.document_type_id ? Number(req.query.document_type_id) : null;
  const country = req.query.country ? String(req.query.country) : null;
  const verified = req.query.verified !== undefined ? (String(req.query.verified) === '1') : null;
  const conditions: SQL<unknown>[] = [];
  if (docTypeId) conditions.push(eq(docFormatVariants.document_type_id, docTypeId));
  if (country) conditions.push(or(eq(docFormatVariants.country, country), isNull(docFormatVariants.country)) as SQL<unknown>);
  if (verified !== null) conditions.push(eq(docFormatVariants.verified, verified));
  const rows = await db.select({
    id: docFormatVariants.id,
    document_type_id: docFormatVariants.document_type_id,
    country: docFormatVariants.country,
    region: docFormatVariants.region,
    institution_kind: docFormatVariants.institution_kind,
    spec: docFormatVariants.spec,
    verified: docFormatVariants.verified,
    source_url: docFormatVariants.source_url,
    notes: docFormatVariants.notes,
    is_active: docFormatVariants.is_active,
    created_at: docFormatVariants.created_at,
    updated_at: docFormatVariants.updated_at,
    type_name: documentTypes.name,
  }).from(docFormatVariants).leftJoin(documentTypes, eq(documentTypes.id, docFormatVariants.document_type_id)).where(conditions.length > 0 ? and(...conditions) : sql`true`).orderBy(desc(docFormatVariants.id));
  res.json({ format_variants: rows.map(parseFormatVariantRow) });
});

router.post('/format-variants', async (req: Request, res: Response) => {
  const parsed = formatVariantSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const v = parsed.data;
  const dtExists = await db.select({ id: documentTypes.id }).from(documentTypes).where(eq(documentTypes.id, v.document_type_id)).limit(1);
  if (!dtExists[0]) return res.status(404).json({ error: 'Type de document introuvable' });
  const insertResult = await db.insert(docFormatVariants).values({
    document_type_id: v.document_type_id,
    country: v.country ?? null,
    region: v.region ?? null,
    institution_kind: v.institution_kind,
    spec: JSON.stringify(normalizeFormatVariant(v.spec)),
    verified: v.verified,
    source_url: v.source_url ?? null,
    notes: v.notes,
    is_active: v.is_active,
  }).returning({ id: docFormatVariants.id });
  const row = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, insertResult[0].id)).limit(1);
  res.status(201).json({ format_variant: parseFormatVariantRow(row[0]) });
});

router.patch('/format-variants/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, id)).limit(1);
  if (!current[0]) return res.status(404).json({ error: 'Variant introuvable' });
  const parsed = formatVariantSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const v = parsed.data;
  if (v.document_type_id !== undefined) {
    const dtExists = await db.select({ id: documentTypes.id }).from(documentTypes).where(eq(documentTypes.id, v.document_type_id)).limit(1);
    if (!dtExists[0]) return res.status(404).json({ error: 'Type de document introuvable' });
  }
  const rawSpec = v.spec !== undefined ? JSON.stringify(normalizeFormatVariant(v.spec)) : String(current[0].spec ?? '{}');
  await db.update(docFormatVariants).set({
    document_type_id: v.document_type_id ?? current[0].document_type_id,
    country: v.country !== undefined ? v.country : current[0].country,
    region: v.region !== undefined ? v.region : current[0].region,
    institution_kind: v.institution_kind ?? current[0].institution_kind,
    spec: rawSpec,
    verified: v.verified !== undefined ? (v.verified) : current[0].verified,
    source_url: v.source_url !== undefined ? v.source_url : current[0].source_url,
    notes: v.notes ?? current[0].notes,
    is_active: v.is_active !== undefined ? (v.is_active) : current[0].is_active,
    updated_at: new Date(),
  }).where(eq(docFormatVariants.id, id));
  const row = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, id)).limit(1);
  res.json({ format_variant: parseFormatVariantRow(row[0]) });
});

router.delete('/format-variants/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = await db.select().from(docFormatVariants).where(eq(docFormatVariants.id, id)).limit(1);
  if (!current[0]) return res.status(404).json({ error: 'Variant introuvable' });
  // Soft delete si le variant est référencé par des documents (trace conservée).
  const referenced = await db.select({ count: sql<number>`COUNT(*)`.mapWith(Number) }).from(documents).where(eq(documents.format_variant_id, id));
  if (referenced[0]?.count ?? 0 > 0) {
    await db.update(docFormatVariants).set({ is_active: false, updated_at: new Date() }).where(eq(docFormatVariants.id, id));
  } else {
    await db.delete(docFormatVariants).where(eq(docFormatVariants.id, id));
  }
  res.json({ ok: true });
});

// ---------- Refus du harness (audit) ----------
router.get('/rework-refusals', async (_req: Request, res: Response) => {
  const total = await db.select({ count: sql<number>`COUNT(*)`.mapWith(Number) }).from(reworkRefusals);
  const refusals = await db.select({
    id: reworkRefusals.id,
    instruction: reworkRefusals.instruction,
    reason: reworkRefusals.reason,
    model: reworkRefusals.model,
    document_id: reworkRefusals.document_id,
    created_at: reworkRefusals.created_at,
    user_name: users.name,
    user_email: users.email,
    type_name: documentTypes.name,
  }).from(reworkRefusals).leftJoin(users, eq(users.id, reworkRefusals.user_id)).leftJoin(documentTypes, eq(documentTypes.id, reworkRefusals.document_type_id)).orderBy(desc(reworkRefusals.id)).limit(100);
  // Comptabilisation par utilisateur (pour blocage / sanctions)
  const graceDays = Math.max(0, Number(await getSetting('rework_refusal_grace_days') ?? 7));
  const byUser = await db.select({
    user_id: users.id,
    name: users.name,
    email: users.email,
    is_active: users.is_active,
    blocked_at: users.blocked_at,
    block_reason: users.block_reason,
    rework_warned_at: users.rework_warned_at,
    rework_grace_count: users.rework_grace_count,
    refusals: sql<number>`COUNT(*)`.mapWith(Number),
    last_refusal_at: sql<Date>`MAX(${reworkRefusals.created_at})`,
  }).from(users).innerJoin(reworkRefusals, eq(users.id, reworkRefusals.user_id)).groupBy(users.id).orderBy(desc(sql`COUNT(*)`), users.id);
  const byUserMapped = byUser.map((u) => {
    const status = sanctionStatus({ is_active: u.is_active, rework_warned_at: u.rework_warned_at }, graceDays);
    return {
      ...u,
      grace_expires_at: graceExpiresAt(u.rework_warned_at, graceDays),
      sanction_status: status,
      grace_expired: u.rework_warned_at !== null && status === 'active',
    };
  });
  const threshold = Number(await getSetting('rework_refusal_block_threshold') ?? 0);
  const graceRefusals = Math.max(0, Number(await getSetting('rework_refusal_grace_refusals') ?? 2));
  res.json({ refusals, total: total[0]?.count ?? 0, by_user: byUserMapped, block_threshold: threshold, grace_refusals: graceRefusals, grace_days: graceDays });
});

// ---------- Notifications admin (in-app) ----------
router.get('/notifications', async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  res.json({
    notifications: await listNotifications(userId),
    unread: await unreadNotificationsCount(userId),
  });
});

router.post('/notifications/read-all', async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const updated = await markAllNotificationsRead(userId);
  res.json({ ok: true, updated });
});

router.post('/notifications/:id/read', async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const id = Number(req.params.id);
  if (!await markNotificationRead(id, userId)) return res.status(404).json({ error: 'Notification introuvable' });
  res.json({ ok: true });
});

// ---------- E-mail : test de configuration ----------
router.post('/settings/test-email', async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const user = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user[0]) return res.status(404).json({ error: 'Utilisateur introuvable' });
  if (!await isMailConfigured()) {
    return res.status(400).json({ error: 'E-mails désactivés ou SMTP non configuré (hôte et expéditeur requis).' });
  }
  const siteName = (await getSetting('site_name')) ?? 'AfroDocs';
  try {
    const r = await sendMail({
      to: user[0].email,
      subject: `Test — configuration e-mail ${siteName}`,
      text: 'Cet e-mail confirme que la configuration SMTP fonctionne correctement.',
    });
    res.json({ ok: true, channel: r.channel });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ error: `Échec de l'envoi : ${message.slice(0, 300)}` });
  }
});

// ---------- Overview ----------
router.get('/overview', async (_req: Request, res: Response) => {
  const usersCount = await db.select({ count: sql<number>`COUNT(*)`.mapWith(Number) }).from(users);
  const docsCount = await db.select({ count: sql<number>`COUNT(*)`.mapWith(Number) }).from(documents);
  const generatedCount = await db.select({ count: sql<number>`COUNT(*)`.mapWith(Number) }).from(documents).where(eq(documents.status, 'generated'));
  const creditsTotal = await db.select({ sum: sql<number>`COALESCE(SUM(credits),0)`.mapWith(Number) }).from(users);
  const creditsSpent = await db.select({ sum: sql<number>`COALESCE(SUM(credits_charged),0)`.mapWith(Number) }).from(documents).where(eq(documents.status, 'generated'));
  const purchases = await db.select({ sum: sql<number>`COALESCE(SUM(amount),0)`.mapWith(Number) }).from(transactions).where(eq(transactions.type, 'purchase'));
  const docTypesCount = await db.select({ count: sql<number>`COUNT(*)`.mapWith(Number) }).from(documentTypes).where(eq(documentTypes.is_active, true));
  const providersCount = await db.select({ count: sql<number>`COUNT(*)`.mapWith(Number) }).from(providers).where(eq(providers.is_active, true));
  // Conformité documentaire : couverture des variants et taux de passage.
  const variantsActive = await db.select({ count: sql<number>`COUNT(*)`.mapWith(Number) }).from(docFormatVariants).where(eq(docFormatVariants.is_active, true));
  const coveredCountries = await db.select({ country: docFormatVariants.country }).from(docFormatVariants).where(and(eq(docFormatVariants.is_active, true), isNotNull(docFormatVariants.country))).groupBy(docFormatVariants.country);
  const conformityByType = await db.select({
    type_name: documentTypes.name,
    scored: sql<number>`COUNT(*)`.mapWith(Number),
    passed: sql<number>`COALESCE(SUM(CASE WHEN ${documents.conformity_score} >= 80 THEN 1 ELSE 0 END), 0)`.mapWith(Number),
  }).from(documents).innerJoin(documentTypes, eq(documentTypes.id, documents.document_type_id)).where(and(eq(documents.status, 'generated'), isNotNull(documents.conformity_score))).groupBy(documentTypes.id, documentTypes.name).orderBy(desc(sql`COUNT(*)`)).limit(10);
  const passRate = await db.select({
    scored: sql<number>`COUNT(*)`.mapWith(Number),
    passed: sql<number>`COALESCE(SUM(CASE WHEN conformity_score >= 80 THEN 1 ELSE 0 END), 0)`.mapWith(Number),
  }).from(documents).where(and(eq(documents.status, 'generated'), isNotNull(documents.conformity_score)));
  const recentDocs = await db.select({
    id: documents.id,
    title: documents.title,
    status: documents.status,
    created_at: documents.created_at,
    user_name: users.name,
    type_name: documentTypes.name,
  }).from(documents).innerJoin(users, eq(users.id, documents.user_id)).innerJoin(documentTypes, eq(documentTypes.id, documents.document_type_id)).orderBy(desc(documents.id)).limit(10);
  const recentTx = await db.select({
    id: transactions.id,
    user_id: transactions.user_id,
    amount: transactions.amount,
    type: transactions.type,
    description: transactions.description,
    created_at: transactions.created_at,
    user_name: users.name,
  }).from(transactions).innerJoin(users, eq(users.id, transactions.user_id)).orderBy(desc(transactions.id)).limit(10);
  // Boucle d'acceptation (B4) : taux global = acceptés / verdicts renseignés.
  const acc = await db.select({
    answered: sql<number>`COALESCE(SUM(CASE WHEN accepted IS NOT NULL THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    accepted: sql<number>`COALESCE(SUM(CASE WHEN accepted = true THEN 1 ELSE 0 END), 0)`.mapWith(Number),
  }).from(deliveries);
  const accAnswered = Number(acc[0]?.answered ?? 0);
  const accAccepted = Number(acc[0]?.accepted ?? 0);
  // Paiements K-PAY : stats des 30 derniers jours.
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const paymentStats30d = await db.select({
    total: sql<number>`COUNT(*)`.mapWith(Number),
    successful: sql<number>`COALESCE(SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    pending: sql<number>`COALESCE(SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    collected: sql<number>`COALESCE(SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END), 0)`.mapWith(Number),
  }).from(paymentOrders).where(gte(paymentOrders.created_at, thirtyDaysAgo));
  const pTotal = paymentStats30d[0].total;
  const pSuccessful = paymentStats30d[0].successful;
  const pPending = paymentStats30d[0].pending;
  const pCollected = paymentStats30d[0].collected;
  const payments = {
    totalOrders: pTotal,
    successfulOrders: pSuccessful,
    pendingOrders: pPending,
    collected: pCollected,
    successRate: pTotal > 0 ? Math.round((pSuccessful / pTotal) * 100) : 0,
  };
  res.json({
    stats: { users: usersCount[0]?.count ?? 0, docs: docsCount[0]?.count ?? 0, generated: generatedCount[0]?.count ?? 0, creditsTotal: creditsTotal[0]?.sum ?? 0, creditsSpent: creditsSpent[0]?.sum ?? 0, purchases: purchases[0]?.sum ?? 0, docTypes: docTypesCount[0]?.count ?? 0, providers: providersCount[0]?.count ?? 0 },
    recent_documents: recentDocs,
    recent_transactions: recentTx,
    format_coverage: { variants: variantsActive[0]?.count ?? 0, countries_covered: coveredCountries.length },
    conformity_by_type: conformityByType,
    conformity_pass_rate: {
      scored: passRate[0].scored,
      passed: Number(passRate[0].passed),
      rate: passRate[0].scored > 0 ? Math.round((Number(passRate[0].passed) / passRate[0].scored) * 100) : 0,
    },
    acceptance: {
      answered: accAnswered,
      accepted: accAccepted,
      rate: accAnswered > 0 ? Math.round((accAccepted / accAnswered) * 100) : 0,
    },
    payments,
  });
});

// ---------- Boucle d'acceptation (B4) ----------
router.get('/deliveries', async (_req: Request, res: Response) => {
  const stats = await acceptanceStats();
  res.json({ stats, recent: await recentRejections(15) });
});

// ---------- Enrichissement des variants (B4 phase 2) ----------
const enrichmentApplySchema = z.object({
  variant_id: z.number().int().positive(),
  kind: z.enum(['mention', 'attachment', 'recipient', 'closing']),
  value: z.string().min(1).max(1000),
});

router.get('/enrichment', async (_req: Request, res: Response) => {
  res.json({ groups: await rejectionInsights() });
});

router.post('/enrichment/apply', async (req: Request, res: Response) => {
  const parsed = enrichmentApplySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const { userId } = req as Request & { userId: number };
  const { variant_id, kind, value } = parsed.data;
  try {
    const { variant, suggestion } = await applyVariantSuggestion(variant_id, kind, value, userId);
    res.json({ format_variant: variant, suggestion });
  } catch (err) {
    if (err instanceof EnrichmentError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

// ---------- Paiements K-PAY ----------
router.get('/payments', async (req: Request, res: Response) => {
  const status = req.query.status as string | undefined;
  const userId = req.query.user_id ? parseInt(req.query.user_id as string, 10) : undefined;
  const from = req.query.from as string | undefined;
  const to = req.query.to as string | undefined;
  const limit = parseInt(req.query.limit as string) || 50;
  const offset = parseInt(req.query.offset as string) || 0;
  const { orders, total } = await listPaymentOrders({ status, userId, from, to, limit, offset });
  res.json({ orders, total, limit, offset });
});

router.get('/payments/stats', async (_req: Request, res: Response) => {
  res.json(await getPaymentStats());
});

router.get('/payments/kpay-settings', async (_req: Request, res: Response) => {
  const settings = await getKpaySettings();
  res.json({
    enabled: settings.enabled,
    mode: settings.mode,
    defaultProvider: settings.defaultProvider,
    hasApiKey: !!settings.apiKey,
    hasUsername: !!settings.username,
    hasPassword: !!settings.password,
    hasRetailerId: !!settings.retailerId,
    hasWebhookSecret: !!settings.webhookSecret,
  });
});

router.post('/payments/expire', async (_req: Request, res: Response) => {
  const expired = await expirePendingPayments();
  res.json({ expired });
});

// ---------- Journal d'audit ----------
router.get('/audit-logs', async (req: Request, res: Response) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const userId = req.query.user_id ? Number(req.query.user_id) : null;
  const action = req.query.action ? String(req.query.action) : null;
  const dateFrom = req.query.from ? String(req.query.from) : null;
  const dateTo = req.query.to ? String(req.query.to) : null;
  const search = req.query.q ? String(req.query.q) : null;

  const conditions: SQL[] = [];
  if (userId) conditions.push(eq(auditLogs.user_id, userId));
  if (action) conditions.push(eq(auditLogs.action, action));
  if (dateFrom) conditions.push(gte(auditLogs.created_at, new Date(dateFrom)));
  if (dateTo) conditions.push(lte(auditLogs.created_at, new Date(`${dateTo}T23:59:59`)));
  if (search) {
    const pattern = `%${search}%`;
    conditions.push(or(
      ilike(auditLogs.action, pattern),
      ilike(auditLogs.target_type, pattern),
      ilike(sql`${auditLogs.details}::text`, pattern),
      ilike(users.name, pattern),
      ilike(users.email, pattern),
    )!);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const countRow = await db.select({ c: sql<number>`COUNT(*)`.mapWith(Number) })
    .from(auditLogs).leftJoin(users, eq(auditLogs.user_id, users.id)).where(where);

  const rows = await db.select({
    id: auditLogs.id,
    user_id: auditLogs.user_id,
    action: auditLogs.action,
    target_type: auditLogs.target_type,
    target_id: auditLogs.target_id,
    details: auditLogs.details,
    ip_address: auditLogs.ip_address,
    created_at: auditLogs.created_at,
    user_name: users.name,
    user_email: users.email,
  }).from(auditLogs).leftJoin(users, eq(auditLogs.user_id, users.id)).where(where)
    .orderBy(desc(auditLogs.id)).limit(limit).offset(offset);

  // Actions distinctes pour le filtre déroulant
  const actions = (await db.selectDistinct({ action: auditLogs.action }).from(auditLogs).orderBy(auditLogs.action))
    .map((r) => r.action);

  res.json({ logs: rows, total: countRow[0]?.c ?? 0, actions, limit, offset });
});

export default router;
