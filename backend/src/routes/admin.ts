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

const router = Router();
router.use(requireAuth, requireAdmin);

// ---------- Helpers ----------
function parseDocType(row: Record<string, unknown>) {
  return {
    ...row,
    regions: JSON.parse(String(row.regions)),
    countries: JSON.parse(String(row.countries)),
    fields: JSON.parse(String(row.fields)),
    template_config: normalizeTemplateConfig(JSON.parse(String(row.template_config ?? '{}')), String(row.template ?? 'letter')),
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

// Config de mise en page partielle acceptée : les valeurs manquantes sont complétées
// par normalizeTemplateConfig() au moment de l'enregistrement.
const templateConfigSchema = z.object({
  font: z
    .object({
      family: z.enum(['serif', 'sans']).optional(),
      size: z.number().min(8).max(24).optional(),
      line_height: z.number().min(1).max(2.5).optional(),
    })
    .optional(),
  block_order: z.array(z.enum(['sender', 'recipient', 'date', 'subject', 'body', 'closing', 'signature'])).optional(),
  margins_mm: z
    .object({
      top: z.number().min(5).max(60).optional(),
      bottom: z.number().min(5).max(60).optional(),
      left: z.number().min(5).max(60).optional(),
      right: z.number().min(5).max(60).optional(),
    })
    .optional(),
});

const docTypeSchema = z.object({
  name: z.string().min(2),
  slug: z
    .string()
    .min(2)
    .regex(/^[a-z0-9-]+$/, 'Slug invalide (minuscules, chiffres, tirets)'),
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
router.get('/document-types', (_req: Request, res: Response) => {
  const rows = db.prepare('SELECT * FROM document_types ORDER BY id DESC').all() as Record<string, unknown>[];
  res.json({ document_types: rows.map(parseDocType) });
});

router.post('/document-types', (req: Request, res: Response) => {
  const parsed = docTypeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const d = parsed.data;
  if (db.prepare('SELECT id FROM document_types WHERE slug = ?').get(d.slug)) {
    return res.status(409).json({ error: 'Ce slug existe déjà' });
  }
  const info = db
    .prepare(
      `INSERT INTO document_types (name, slug, description, category, icon, regions, countries, credits_cost, fields, system_prompt, output_format, template, template_config, language, writer_agent_id, reviewer_agent_id, localizer_agent_id, is_active)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      d.name,
      d.slug,
      d.description,
      d.category,
      d.icon,
      JSON.stringify(d.regions),
      JSON.stringify(d.countries),
      d.credits_cost,
      JSON.stringify(d.fields),
      d.system_prompt,
      d.output_format,
      d.template,
      JSON.stringify(normalizeTemplateConfig(d.template_config, d.template)),
      d.language,
      d.writer_agent_id ?? null,
      d.reviewer_agent_id ?? null,
      d.localizer_agent_id ?? null,
      d.is_active ? 1 : 0
    );
  const row = db.prepare('SELECT * FROM document_types WHERE id = ?').get(Number(info.lastInsertRowid)) as Record<string, unknown>;
  res.status(201).json({ document_type: parseDocType(row) });
});

router.patch('/document-types/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!db.prepare('SELECT id FROM document_types WHERE id = ?').get(id)) return res.status(404).json({ error: 'Introuvable' });
  const parsed = docTypeSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const d = parsed.data;

  const current = db.prepare('SELECT * FROM document_types WHERE id = ?').get(id) as Record<string, unknown>;
  const merged = {
    name: d.name ?? current.name,
    slug: d.slug ?? current.slug,
    description: d.description ?? current.description,
    category: d.category ?? current.category,
    icon: d.icon ?? current.icon,
    regions: d.regions ?? JSON.parse(String(current.regions)),
    countries: d.countries ?? JSON.parse(String(current.countries)),
    credits_cost: d.credits_cost ?? current.credits_cost,
    fields: d.fields ?? JSON.parse(String(current.fields)),
    system_prompt: d.system_prompt ?? current.system_prompt,
    output_format: d.output_format ?? current.output_format,
    template: d.template ?? current.template,
    template_config: normalizeTemplateConfig(
      d.template_config ?? JSON.parse(String(current.template_config ?? '{}')),
      d.template ?? String(current.template ?? 'letter')
    ),
    language: d.language ?? current.language,
    writer_agent_id: d.writer_agent_id ?? current.writer_agent_id,
    reviewer_agent_id: d.reviewer_agent_id ?? current.reviewer_agent_id,
    localizer_agent_id: d.localizer_agent_id ?? current.localizer_agent_id,
    is_active: d.is_active ?? Boolean(current.is_active),
  };
  db.prepare(
    `UPDATE document_types SET name=?, slug=?, description=?, category=?, icon=?, regions=?, countries=?, credits_cost=?, fields=?, system_prompt=?, output_format=?, template=?, template_config=?, language=?, writer_agent_id=?, reviewer_agent_id=?, localizer_agent_id=?, is_active=? WHERE id=?`
  ).run(
    merged.name,
    merged.slug,
    merged.description,
    merged.category,
    merged.icon,
    JSON.stringify(merged.regions),
    JSON.stringify(merged.countries),
    merged.credits_cost,
    JSON.stringify(merged.fields),
    merged.system_prompt,
    merged.output_format,
    merged.template,
    JSON.stringify(merged.template_config),
    merged.language,
    merged.writer_agent_id ?? null,
    merged.reviewer_agent_id ?? null,
    merged.localizer_agent_id ?? null,
    merged.is_active ? 1 : 0,
    id
  );
  const row = db.prepare('SELECT * FROM document_types WHERE id = ?').get(id) as Record<string, unknown>;
  res.json({ document_type: parseDocType(row) });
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

router.get('/agents', (_req: Request, res: Response) => {
  const rows = db
    .prepare(
      `SELECT a.*, p.name as provider_name, p.type as provider_type, p.default_model
       FROM agents a LEFT JOIN providers p ON p.id = a.provider_id ORDER BY a.id DESC`
    )
    .all();
  res.json({ agents: rows });
});

router.post('/agents', (req: Request, res: Response) => {
  const parsed = agentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const a = parsed.data;
  if (db.prepare('SELECT id FROM agents WHERE slug = ?').get(a.slug)) return res.status(409).json({ error: 'Ce slug existe déjà' });
  const info = db
    .prepare('INSERT INTO agents (name, slug, description, role, system_prompt, provider_id, model, temperature, max_tokens, is_active) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(a.name, a.slug, a.description, a.role, a.system_prompt, a.provider_id ?? null, a.model ?? null, a.temperature, a.max_tokens, a.is_active ? 1 : 0);
  res.status(201).json({ agent: db.prepare('SELECT * FROM agents WHERE id = ?').get(Number(info.lastInsertRowid)) });
});

router.patch('/agents/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent | undefined;
  if (!current) return res.status(404).json({ error: 'Agent introuvable' });
  const parsed = agentSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const a = parsed.data;
  db.prepare(
    'UPDATE agents SET name=?, slug=?, description=?, role=?, system_prompt=?, provider_id=?, model=?, temperature=?, max_tokens=?, is_active=? WHERE id=?'
  ).run(
    a.name ?? current.name,
    a.slug ?? current.slug,
    a.description ?? current.description,
    a.role ?? current.role,
    a.system_prompt ?? current.system_prompt,
    a.provider_id ?? current.provider_id,
    a.model ?? current.model,
    a.temperature ?? current.temperature,
    a.max_tokens ?? current.max_tokens,
    a.is_active !== undefined ? (a.is_active ? 1 : 0) : current.is_active,
    id
  );
  res.json({ agent: db.prepare('SELECT * FROM agents WHERE id = ?').get(id) });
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

router.get('/providers', (_req: Request, res: Response) => {
  const rows = db
    .prepare('SELECT id, name, type, base_url, default_model, is_active, created_at, api_key FROM providers ORDER BY id')
    .all() as { id: number; name: string; type: string; base_url: string | null; default_model: string; is_active: number; created_at: string; api_key: string }[];
  // Ne jamais renvoyer la clé — indiquer si elle existe
  const providers = rows.map((r) => ({
    id: r.id, name: r.name, type: r.type, base_url: r.base_url,
    default_model: r.default_model, is_active: r.is_active, created_at: r.created_at,
    has_key: r.api_key !== '' && r.api_key !== null ? 1 : 0,
  }));
  res.json({ providers, model_suggestions: { openai: listAvailableModels('openai'), anthropic: listAvailableModels('anthropic') } });
});

router.post('/providers', (req: Request, res: Response) => {
  const parsed = providerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const p = parsed.data;
  const info = db
    .prepare('INSERT INTO providers (name, type, base_url, api_key, default_model, is_active) VALUES (?,?,?,?,?,?)')
    .run(p.name, p.type, p.base_url ?? null, encrypt(p.api_key), p.default_model, p.is_active ? 1 : 0);
  res.status(201).json({ provider: db.prepare('SELECT * FROM providers WHERE id = ?').get(Number(info.lastInsertRowid)) });
});

router.patch('/providers/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as { name: string; type: string; base_url: string | null; api_key: string; default_model: string; is_active: number } | undefined;
  if (!current) return res.status(404).json({ error: 'Fournisseur introuvable' });
  const parsed = providerSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const p = parsed.data;
  // Chiffrer la clé si fournie et non vide ; conserver l'ancienne sinon
  const apiKey = p.api_key !== undefined && p.api_key !== '' ? encrypt(p.api_key) : current.api_key;
  db.prepare('UPDATE providers SET name=?, type=?, base_url=?, api_key=?, default_model=?, is_active=? WHERE id=?').run(
    p.name ?? current.name,
    p.type ?? current.type,
    p.base_url !== undefined ? p.base_url : current.base_url,
    apiKey,
    p.default_model ?? current.default_model,
    p.is_active !== undefined ? (p.is_active ? 1 : 0) : current.is_active,
    id
  );
  res.json({ provider: db.prepare('SELECT id, name, type, base_url, default_model, is_active, created_at FROM providers WHERE id = ?').get(id) });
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

router.get('/packages', (_req: Request, res: Response) => {
  res.json({ packages: db.prepare('SELECT * FROM credit_packages ORDER BY credits ASC').all() });
});

router.post('/packages', (req: Request, res: Response) => {
  const parsed = packageSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const p = parsed.data;
  const info = db
    .prepare('INSERT INTO credit_packages (name, description, credits, price, badge, is_active) VALUES (?,?,?,?,?,?)')
    .run(p.name, p.description, p.credits, p.price, p.badge ?? null, p.is_active ? 1 : 0);
  res.status(201).json({ package: db.prepare('SELECT * FROM credit_packages WHERE id = ?').get(Number(info.lastInsertRowid)) });
});

router.patch('/packages/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = db.prepare('SELECT * FROM credit_packages WHERE id = ?').get(id) as { name: string; description: string; credits: number; price: number; badge: string | null; is_active: number } | undefined;
  if (!current) return res.status(404).json({ error: 'Package introuvable' });
  const parsed = packageSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const p = parsed.data;
  db.prepare('UPDATE credit_packages SET name=?, description=?, credits=?, price=?, badge=?, is_active=? WHERE id=?').run(
    p.name ?? current.name,
    p.description ?? current.description,
    p.credits ?? current.credits,
    p.price ?? current.price,
    p.badge !== undefined ? p.badge : current.badge,
    p.is_active !== undefined ? (p.is_active ? 1 : 0) : current.is_active,
    id
  );
  res.json({ package: db.prepare('SELECT * FROM credit_packages WHERE id = ?').get(id) });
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

router.get('/currencies', (_req: Request, res: Response) => {
  res.json({ currencies: listCurrencies() });
});

router.post('/currencies', (req: Request, res: Response) => {
  const parsed = currencySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const c = parsed.data;
  if (db.prepare('SELECT code FROM currencies WHERE code = ?').get(c.code)) {
    return res.status(409).json({ error: 'Ce code de devise existe déjà' });
  }
  db.prepare('INSERT INTO currencies (code, name, symbol, position, decimal_digits, is_active) VALUES (?,?,?,?,?,?)').run(
    c.code,
    c.name,
    c.symbol,
    c.position,
    c.decimal_digits,
    c.is_active ? 1 : 0
  );
  const row = db.prepare('SELECT * FROM currencies WHERE code = ?').get(c.code) as Currency;
  res.status(201).json({ currency: { ...row, is_active: Boolean(row.is_active) } });
});

router.patch('/currencies/:code', (req: Request, res: Response) => {
  const code = String(req.params.code).toUpperCase();
  const current = db.prepare('SELECT * FROM currencies WHERE code = ?').get(code) as Currency | undefined;
  if (!current) return res.status(404).json({ error: 'Devise introuvable' });
  const parsed = currencySchema
    .omit({ code: true })
    .partial()
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const c = parsed.data;
  db.prepare('UPDATE currencies SET name=?, symbol=?, position=?, decimal_digits=?, is_active=? WHERE code=?').run(
    c.name ?? current.name,
    c.symbol ?? current.symbol,
    c.position ?? current.position,
    c.decimal_digits ?? current.decimal_digits,
    c.is_active !== undefined ? (c.is_active ? 1 : 0) : current.is_active,
    code
  );
  const row = db.prepare('SELECT * FROM currencies WHERE code = ?').get(code) as Currency;
  res.json({ currency: { ...row, is_active: Boolean(row.is_active) } });
});

// ---------- Settings ----------
router.get('/settings', (_req: Request, res: Response) => {
  const settings = getSettings();
  res.json({ settings, regions: REGIONS, currencies: listCurrencies() });
});

router.patch('/settings', (req: Request, res: Response) => {
  const parsed = z
    .object({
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
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const s = parsed.data;
  if (s.site_name !== undefined) setSetting('site_name', s.site_name);
  if (s.site_tagline !== undefined) setSetting('site_tagline', s.site_tagline);
  if (s.currency !== undefined) {
    if (!db.prepare('SELECT code FROM currencies WHERE code = ?').get(s.currency.toUpperCase())) {
      return res.status(400).json({ error: 'Code de devise inconnu. Ajoutez d’abord la devise dans « Devises ».' });
    }
    setSetting('currency', s.currency.toUpperCase());
  }
  if (s.registration_bonus_credits !== undefined) setSetting('registration_bonus_credits', String(s.registration_bonus_credits));
  if (s.min_credits_for_generation !== undefined) setSetting('min_credits_for_generation', String(s.min_credits_for_generation));
  if (s.rework_refusal_block_threshold !== undefined) setSetting('rework_refusal_block_threshold', String(s.rework_refusal_block_threshold));
  if (s.rework_refusal_grace_refusals !== undefined) setSetting('rework_refusal_grace_refusals', String(s.rework_refusal_grace_refusals));
  if (s.rework_refusal_grace_days !== undefined) setSetting('rework_refusal_grace_days', String(s.rework_refusal_grace_days));
  if (s.rework_refusal_grace_alert_days !== undefined) setSetting('rework_refusal_grace_alert_days', String(s.rework_refusal_grace_alert_days));
  if (s.conformity_autofix !== undefined) setSetting('conformity_autofix', s.conformity_autofix ? '1' : '0');
  if (s.acceptance_reminder_days !== undefined) setSetting('acceptance_reminder_days', String(s.acceptance_reminder_days));
  if (s.mail_enabled !== undefined) setSetting('mail_enabled', s.mail_enabled ? '1' : '0');
  if (s.smtp_host !== undefined) setSetting('smtp_host', s.smtp_host);
  if (s.smtp_port !== undefined) setSetting('smtp_port', String(s.smtp_port));
  if (s.smtp_user !== undefined) setSetting('smtp_user', s.smtp_user);
  // Mot de passe SMTP : écriture seule — une valeur vide conserve le mot de passe actuel.
  if (s.smtp_pass !== undefined && s.smtp_pass !== '') setSetting('smtp_pass', s.smtp_pass);
  if (s.smtp_from !== undefined) setSetting('smtp_from', s.smtp_from);
  if (s.default_provider_id !== undefined) setSetting('default_provider_id', String(s.default_provider_id ?? ''));
  if (s.default_writer_agent_id !== undefined) setSetting('default_writer_agent_id', String(s.default_writer_agent_id ?? ''));
  if (s.default_reviewer_agent_id !== undefined) setSetting('default_reviewer_agent_id', String(s.default_reviewer_agent_id ?? ''));
  if (s.pricing_tiers !== undefined) setSetting('pricing_tiers', JSON.stringify(s.pricing_tiers));
  // K-PAY settings
  if (s.payment_mode !== undefined) setSetting('payment_mode', s.payment_mode);
  if (s.kpay_enabled !== undefined) setSetting('kpay_enabled', s.kpay_enabled ? '1' : '0');
  if (s.kpay_api_key !== undefined && s.kpay_api_key !== '') setSetting('kpay_api_key', s.kpay_api_key);
  if (s.kpay_username !== undefined && s.kpay_username !== '') setSetting('kpay_username', s.kpay_username);
  if (s.kpay_password !== undefined && s.kpay_password !== '') setSetting('kpay_password', s.kpay_password);
  if (s.kpay_retailer_id !== undefined && s.kpay_retailer_id !== '') setSetting('kpay_retailer_id', s.kpay_retailer_id);
  if (s.kpay_webhook_secret !== undefined && s.kpay_webhook_secret !== '') setSetting('kpay_webhook_secret', s.kpay_webhook_secret);
  if (s.kpay_default_provider !== undefined) setSetting('kpay_default_provider', s.kpay_default_provider);

  // Audit logging (Phase 2) : trace de la mise à jour des réglages.
  const adminId = (req as Request & { userId: number }).userId;
  const changedKeys = Object.keys(s).filter((k) => (s as Record<string, unknown>)[k] !== undefined);
  logAudit({ userId: adminId, action: 'settings.update', targetType: 'settings', targetId: null,
    details: { keys: changedKeys }, ipAddress: extractIp(req) });

  res.json({ settings: getSettings() });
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
  spec: z
    .object({
      recipient: z.string().max(500).optional(),
      closing: z.string().max(1000).optional(),
      closing_register: z.string().max(100).optional(),
      required_mentions: z.array(z.string().max(300)).max(20).optional(),
      attachments: z.array(z.string().max(300)).max(20).optional(),
      subject_prefix: z.string().max(50).optional(),
      content_overrides: z.record(z.unknown()).optional(),
    })
    .default({}),
  verified: z.boolean().optional().default(false),
  source_url: z.string().url().nullable().optional(),
  notes: z.string().max(2000).optional().default(''),
  is_active: z.boolean().optional().default(true),
});

router.get('/format-variants', (req: Request, res: Response) => {
  const docTypeId = req.query.document_type_id ? Number(req.query.document_type_id) : null;
  const country = req.query.country ? String(req.query.country) : null;
  const verified = req.query.verified !== undefined ? (String(req.query.verified) === '1' ? 1 : 0) : null;
  let sql = `SELECT v.*, dt.name as type_name FROM doc_format_variants v LEFT JOIN document_types dt ON dt.id = v.document_type_id WHERE 1=1`;
  const params: (number | string)[] = [];
  if (docTypeId) {
    sql += ' AND v.document_type_id = ?';
    params.push(docTypeId);
  }
  if (country) {
    sql += ' AND (v.country = ? OR v.country IS NULL)';
    params.push(country);
  }
  if (verified !== null) {
    sql += ' AND v.verified = ?';
    params.push(verified);
  }
  sql += ' ORDER BY v.id DESC';
  const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
  res.json({ format_variants: rows.map(parseFormatVariantRow) });
});

router.post('/format-variants', (req: Request, res: Response) => {
  const parsed = formatVariantSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const v = parsed.data;
  if (!db.prepare('SELECT id FROM document_types WHERE id = ?').get(v.document_type_id)) {
    return res.status(404).json({ error: 'Type de document introuvable' });
  }
  const info = db
    .prepare(
      `INSERT INTO doc_format_variants (document_type_id, country, region, institution_kind, spec, verified, source_url, notes, is_active)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .run(
      v.document_type_id,
      v.country ?? null,
      v.region ?? null,
      v.institution_kind,
      JSON.stringify(normalizeFormatVariant(v.spec)),
      v.verified ? 1 : 0,
      v.source_url ?? null,
      v.notes,
      v.is_active ? 1 : 0
    );
  const row = db.prepare('SELECT * FROM doc_format_variants WHERE id = ?').get(Number(info.lastInsertRowid)) as Record<string, unknown>;
  res.status(201).json({ format_variant: parseFormatVariantRow(row) });
});

router.patch('/format-variants/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = db.prepare('SELECT * FROM doc_format_variants WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!current) return res.status(404).json({ error: 'Variant introuvable' });
  const parsed = formatVariantSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const v = parsed.data;
  if (v.document_type_id !== undefined && !db.prepare('SELECT id FROM document_types WHERE id = ?').get(v.document_type_id)) {
    return res.status(404).json({ error: 'Type de document introuvable' });
  }
  const rawSpec = v.spec !== undefined ? JSON.stringify(normalizeFormatVariant(v.spec)) : String(current.spec ?? '{}');
  db.prepare(
    `UPDATE doc_format_variants
     SET document_type_id=?, country=?, region=?, institution_kind=?, spec=?, verified=?, source_url=?, notes=?, is_active=?, updated_at=datetime('now')
     WHERE id=?`
  ).run(
    v.document_type_id ?? current.document_type_id,
    v.country !== undefined ? v.country : current.country,
    v.region !== undefined ? v.region : current.region,
    v.institution_kind ?? current.institution_kind,
    rawSpec,
    v.verified !== undefined ? (v.verified ? 1 : 0) : current.verified,
    v.source_url !== undefined ? v.source_url : current.source_url,
    v.notes ?? current.notes,
    v.is_active !== undefined ? (v.is_active ? 1 : 0) : current.is_active,
    id
  );
  const row = db.prepare('SELECT * FROM doc_format_variants WHERE id = ?').get(id) as Record<string, unknown>;
  res.json({ format_variant: parseFormatVariantRow(row) });
});

router.delete('/format-variants/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const current = db.prepare('SELECT * FROM doc_format_variants WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!current) return res.status(404).json({ error: 'Variant introuvable' });
  // Soft delete si le variant est référencé par des documents (trace conservée).
  const referenced = (db.prepare('SELECT COUNT(*) as c FROM documents WHERE format_variant_id = ?').get(id) as { c: number }).c;
  if (referenced > 0) {
    db.prepare('UPDATE doc_format_variants SET is_active = 0, updated_at = datetime(\'now\') WHERE id = ?').run(id);
  } else {
    db.prepare('DELETE FROM doc_format_variants WHERE id = ?').run(id);
  }
  res.json({ ok: true });
});

// ---------- Refus du harness (audit) ----------
router.get('/rework-refusals', (_req: Request, res: Response) => {
  const total = (db.prepare('SELECT COUNT(*) as c FROM rework_refusals').get() as { c: number }).c;
  const refusals = db
    .prepare(
      `SELECT r.id, r.instruction, r.reason, r.model, r.document_id, r.created_at,
              u.name as user_name, u.email as user_email,
              dt.name as type_name
       FROM rework_refusals r
       LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN document_types dt ON dt.id = r.document_type_id
       ORDER BY r.id DESC LIMIT 100`
    )
    .all();
  // Comptabilisation par utilisateur (pour blocage / sanctions) : seuls les utilisateurs
  // ayant au moins un refus sont listés, du plus récidiviste au moins. Le statut de
  // sanction (« Averti » intermédiaire) et la date d'expiration du délai de grâce sont
  // calculés ici pour que l'UI admin reste cohérente avec la logique de sanctions.
  const graceDays = Math.max(0, Number(getSetting('rework_refusal_grace_days') ?? 7));
  const byUser = (
    db
      .prepare(
        `SELECT u.id as user_id, u.name, u.email, u.is_active, u.blocked_at, u.block_reason, u.rework_warned_at, u.rework_grace_count,
                COUNT(r.id) as refusals,
                MAX(r.created_at) as last_refusal_at
         FROM users u
         JOIN rework_refusals r ON r.user_id = u.id
         GROUP BY u.id
         ORDER BY COUNT(r.id) DESC, u.id ASC`
      )
      .all() as {
      user_id: number;
      name: string;
      email: string;
      is_active: number;
      blocked_at: string | null;
      block_reason: string | null;
      rework_warned_at: string | null;
      rework_grace_count: number;
      refusals: number;
      last_refusal_at: string | null;
    }[]
  ).map((u) => {
    const status = sanctionStatus({ is_active: u.is_active, rework_warned_at: u.rework_warned_at }, graceDays);
    return {
      ...u,
      grace_expires_at: graceExpiresAt(u.rework_warned_at, graceDays),
      sanction_status: status,
      // Avertissement émis mais délai de grâce expiré (affiché « Actif » mais trace conservée).
      grace_expired: u.rework_warned_at !== null && status === 'active',
    };
  });
  const threshold = Number(getSetting('rework_refusal_block_threshold') ?? 0);
  const graceRefusals = Math.max(0, Number(getSetting('rework_refusal_grace_refusals') ?? 2));
  res.json({ refusals, total, by_user: byUser, block_threshold: threshold, grace_refusals: graceRefusals, grace_days: graceDays });
});

// ---------- Notifications admin (in-app) ----------
router.get('/notifications', (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  res.json({
    notifications: listNotifications(userId),
    unread: unreadNotificationsCount(userId),
  });
});

router.post('/notifications/read-all', (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const updated = markAllNotificationsRead(userId);
  res.json({ ok: true, updated });
});

router.post('/notifications/:id/read', (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const id = Number(req.params.id);
  if (!markNotificationRead(id, userId)) return res.status(404).json({ error: 'Notification introuvable' });
  res.json({ ok: true });
});

// ---------- E-mail : test de configuration ----------
router.post('/settings/test-email', (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const user = db.prepare('SELECT name, email FROM users WHERE id = ?').get(userId) as { name: string; email: string } | undefined;
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });
  if (!isMailConfigured()) {
    return res.status(400).json({ error: 'E-mails désactivés ou SMTP non configuré (hôte et expéditeur requis).' });
  }
  const siteName = getSetting('site_name') ?? 'AfroDocs';
  sendMail({
    to: user.email,
    subject: `Test — configuration e-mail ${siteName}`,
    text: 'Cet e-mail confirme que la configuration SMTP fonctionne correctement.',
  })
    .then((r) => res.json({ ok: true, channel: r.channel }))
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Échec de l'envoi : ${message.slice(0, 300)}` });
    });
});

// ---------- Overview ----------
router.get('/overview', (_req: Request, res: Response) => {
  const users = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  const docs = (db.prepare('SELECT COUNT(*) as c FROM documents').get() as { c: number }).c;
  const generated = (db.prepare("SELECT COUNT(*) as c FROM documents WHERE status = 'generated'").get() as { c: number }).c;
  const creditsTotal = (db.prepare('SELECT COALESCE(SUM(credits),0) as c FROM users').get() as { c: number }).c;
  const creditsSpent = (db.prepare("SELECT COALESCE(SUM(credits_charged),0) as c FROM documents WHERE status = 'generated'").get() as { c: number }).c;
  const purchases = (db.prepare("SELECT COALESCE(SUM(amount),0) as c FROM transactions WHERE type = 'purchase'").get() as { c: number }).c;
  const docTypes = (db.prepare('SELECT COUNT(*) as c FROM document_types WHERE is_active = 1').get() as { c: number }).c;
  const providers = (db.prepare('SELECT COUNT(*) as c FROM providers WHERE is_active = 1').get() as { c: number }).c;
  // Conformité documentaire : couverture des variants et taux de passage.
  const variantsActive = (db.prepare('SELECT COUNT(*) as c FROM doc_format_variants WHERE is_active = 1').get() as { c: number }).c;
  const coveredCountries = (
    db.prepare('SELECT DISTINCT country FROM doc_format_variants WHERE is_active = 1 AND country IS NOT NULL').all() as { country: string }[]
  ).length;
  const conformityByType = db
    .prepare(
      `SELECT dt.name as type_name, COUNT(d.id) as scored,
              SUM(CASE WHEN d.conformity_score >= 80 THEN 1 ELSE 0 END) as passed
       FROM documents d JOIN document_types dt ON dt.id = d.document_type_id
       WHERE d.status = 'generated' AND d.conformity_score IS NOT NULL
       GROUP BY d.document_type_id ORDER BY scored DESC LIMIT 10`
    )
    .all() as { type_name: string; scored: number; passed: number | null }[];
  const passRate = db
    .prepare(
      `SELECT COUNT(*) as scored, SUM(CASE WHEN conformity_score >= 80 THEN 1 ELSE 0 END) as passed
       FROM documents WHERE status = 'generated' AND conformity_score IS NOT NULL`
    )
    .get() as { scored: number; passed: number | null };
  const recentDocs = db
    .prepare(
      `SELECT d.id, d.title, d.status, d.created_at, u.name as user_name, dt.name as type_name
       FROM documents d JOIN users u ON u.id = d.user_id JOIN document_types dt ON dt.id = d.document_type_id
       ORDER BY d.id DESC LIMIT 10`
    )
    .all();
  const recentTx = db.prepare('SELECT t.*, u.name as user_name FROM transactions t JOIN users u ON u.id = t.user_id ORDER BY t.id DESC LIMIT 10').all();
  // Boucle d'acceptation (B4) : taux global = acceptés / verdicts renseignés.
  const acc = db
    .prepare(
      `SELECT SUM(CASE WHEN accepted IS NOT NULL THEN 1 ELSE 0 END) as answered,
              SUM(CASE WHEN accepted = 1 THEN 1 ELSE 0 END) as accepted
       FROM deliveries`
    )
    .get() as { answered: number | null; accepted: number | null };
  const accAnswered = Number(acc.answered ?? 0);
  const accAccepted = Number(acc.accepted ?? 0);
  // Paiements K-PAY : stats des 30 derniers jours.
  const paymentStats30d = db
    .prepare(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) as successful,
              SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END) as pending,
              SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END) as collected
       FROM payment_orders
       WHERE created_at >= datetime('now', '-30 days')`
    )
    .get() as { total: number; successful: number; pending: number; collected: number };
  const payments = {
    totalOrders: paymentStats30d.total,
    successfulOrders: paymentStats30d.successful,
    pendingOrders: paymentStats30d.pending,
    collected: paymentStats30d.collected || 0,
    successRate: paymentStats30d.total > 0 ? Math.round((paymentStats30d.successful / paymentStats30d.total) * 100) : 0,
  };
  res.json({
    stats: { users, docs, generated, creditsTotal, creditsSpent, purchases, docTypes, providers },
    recent_documents: recentDocs,
    recent_transactions: recentTx,
    format_coverage: { variants: variantsActive, countries_covered: coveredCountries },
    conformity_pass_rate: {
      scored: passRate.scored,
      passed: Number(passRate.passed ?? 0),
      rate: passRate.scored > 0 ? Math.round((Number(passRate.passed ?? 0) / passRate.scored) * 100) : 0,
    },
    conformity_by_type: conformityByType.map((r) => ({ ...r, passed: Number(r.passed ?? 0) })),
    acceptance: {
      answered: accAnswered,
      accepted: accAccepted,
      rate: accAnswered > 0 ? Math.round((accAccepted / accAnswered) * 100) : 0,
    },
    payments,
  });
});

// ---------- Boucle d'acceptation (B4) : stats des livraisons + rejets ----------
router.get('/deliveries', (_req: Request, res: Response) => {
  const stats = acceptanceStats();
  res.json({ stats, recent: recentRejections(15) });
});

// ---------- Enrichissement des variants depuis les rejets (B4, phase 3) ----------
const enrichmentApplySchema = z.object({
  variant_id: z.number().int().positive(),
  kind: z.enum(['mention', 'attachment', 'recipient', 'closing']),
  value: z.string().min(1).max(1000),
});

router.get('/enrichment', (_req: Request, res: Response) => {
  res.json({ groups: rejectionInsights() });
});

router.post('/enrichment/apply', (req: Request, res: Response) => {
  const parsed = enrichmentApplySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Données invalides' });
  const { userId } = req as Request & { userId: number };
  const { variant_id, kind, value } = parsed.data;
  try {
    const { variant, suggestion } = applyVariantSuggestion(variant_id, kind, value, userId);
    res.json({ format_variant: variant, suggestion });
  } catch (err) {
    if (err instanceof EnrichmentError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

// ---------- Paiements (K-PAY) ----------
router.get('/payments', (req: Request, res: Response) => {
  const status = req.query.status as string | undefined;
  const userId = req.query.user_id ? parseInt(req.query.user_id as string, 10) : undefined;
  const from = req.query.from as string | undefined;
  const to = req.query.to as string | undefined;
  const limit = parseInt(req.query.limit as string) || 50;
  const offset = parseInt(req.query.offset as string) || 0;
  const { orders, total } = listPaymentOrders({ status, userId, from, to, limit, offset });
  res.json({ orders, total, limit, offset });
});

router.get('/payments/stats', (_req: Request, res: Response) => {
  const stats = getPaymentStats();
  res.json(stats);
});

router.get('/payments/kpay-settings', (_req: Request, res: Response) => {
  const settings = getKpaySettings();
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

router.post('/payments/expire', (_req: Request, res: Response) => {
  const expired = expirePendingPayments();
  res.json({ expired });
});

// ---------- Audit logs ----------

router.get('/audit-logs', (req: Request, res: Response) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const userId = req.query.user_id ? Number(req.query.user_id) : null;
  const action = req.query.action ? String(req.query.action) : null;
  const dateFrom = req.query.from ? String(req.query.from) : null;
  const dateTo = req.query.to ? String(req.query.to) : null;
  const search = req.query.q ? String(req.query.q) : null;

  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (userId) {
    conditions.push('a.user_id = ?');
    params.push(userId);
  }
  if (action) {
    conditions.push('a.action = ?');
    params.push(action);
  }
  if (dateFrom) {
    conditions.push('a.created_at >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    conditions.push('a.created_at <= ?');
    params.push(dateTo + ' 23:59:59');
  }
  if (search) {
    conditions.push('(a.action LIKE ? OR a.target_type LIKE ? OR a.details LIKE ? OR u.name LIKE ? OR u.email LIKE ?)');
    const pattern = `%${search}%`;
    params.push(pattern, pattern, pattern, pattern, pattern);
  }

  const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

  const countRow = db.prepare(
    `SELECT COUNT(*) as c FROM audit_logs a LEFT JOIN users u ON a.user_id = u.id ${where}`
  ).get(...params) as { c: number };

  const rows = db.prepare(
    `SELECT a.id, a.user_id, a.action, a.target_type, a.target_id, a.details, a.ip_address, a.created_at,
            u.name as user_name, u.email as user_email
     FROM audit_logs a
     LEFT JOIN users u ON a.user_id = u.id
     ${where}
     ORDER BY a.id DESC
     LIMIT ? OFFSET ?`
  ).all(...params, limit, offset);

  // Collect unique actions for filter dropdown
  const actions = (db.prepare('SELECT DISTINCT action FROM audit_logs ORDER BY action').all() as { action: string }[])
    .map((r) => r.action);

  res.json({ logs: rows, total: countRow.c, actions, limit, offset });
});

export default router;
