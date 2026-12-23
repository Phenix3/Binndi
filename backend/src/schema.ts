import {
  pgTable,
  serial,
  text,
  integer,
  real,
  boolean,
  timestamp,
  jsonb,
  unique,
  index,
} from 'drizzle-orm/pg-core';

// ============================================================================
// Tenants (Approche C - plateforme B2B multi-tenant)
// ============================================================================

export const tenants = pgTable('tenants', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  plan: text('plan').notNull().default('trial'),
  status: text('status').notNull().default('trial'),
  quota_documents_month: integer('quota_documents_month').notNull().default(200),
  quota_credits_month: integer('quota_credits_month').notNull().default(2000),
  stripe_customer_id: text('stripe_customer_id'),
  webhook_url: text('webhook_url'),
  webhook_secret: text('webhook_secret'),
  created_at: timestamp('created_at').notNull().defaultNow(),
});

// ============================================================================
// Utilisateurs
// ============================================================================

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  password_hash: text('password_hash').notNull(),
  role: text('role').notNull().default('user'),
  credits: real('credits').notNull().default(0),
  is_active: boolean('is_active').notNull().default(true),
  created_at: timestamp('created_at').notNull().defaultNow(),
  last_login_at: timestamp('last_login_at'),
  profile: jsonb('profile').notNull().default({}),
  blocked_at: timestamp('blocked_at'),
  block_reason: text('block_reason'),
  rework_warned_at: timestamp('rework_warned_at'),
  rework_grace_count: integer('rework_grace_count').notNull().default(0),
  token_version: integer('token_version').notNull().default(1),
  failed_login_attempts: integer('failed_login_attempts').notNull().default(0),
  locked_until: timestamp('locked_until'),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  tenantIdx: index('idx_users_tenant').on(table.tenant_id),
}));

// ============================================================================
// tenant_users (un user peut appartenir à plusieurs tenants)
// ============================================================================

export const tenantUsers = pgTable('tenant_users', {
  tenant_id: integer('tenant_id').notNull(),
  user_id: integer('user_id').notNull(),
  role: text('role').notNull().default('member'),
  created_at: timestamp('created_at').notNull().defaultNow(),
}, (table) => ({
  pk: unique('tenant_users_pk').on(table.tenant_id, table.user_id),
  userIdx: index('idx_tenant_users_user').on(table.user_id),
}));

// ============================================================================
// Clés API B2B
// ============================================================================

export const apiKeys = pgTable('api_keys', {
  id: serial('id').primaryKey(),
  tenant_id: integer('tenant_id').notNull(),
  name: text('name').notNull(),
  key_prefix: text('key_prefix').notNull(),
  key_hash: text('key_hash').notNull().unique(),
  last_used_at: timestamp('last_used_at'),
  revoked_at: timestamp('revoked_at'),
  created_at: timestamp('created_at').notNull().defaultNow(),
}, (table) => ({
  tenantIdx: index('idx_api_keys_tenant').on(table.tenant_id),
  prefixIdx: index('idx_api_keys_prefix').on(table.key_prefix),
}));

// ============================================================================
// Compteurs d'usage mensuel (quotas par tenant)
// ============================================================================

export const usageCounters = pgTable('usage_counters', {
  id: serial('id').primaryKey(),
  tenant_id: integer('tenant_id').notNull(),
  period: text('period').notNull(), // 'YYYY-MM'
  documents_used: integer('documents_used').notNull().default(0),
  rework_used: integer('rework_used').notNull().default(0),
  credits_used: real('credits_used').notNull().default(0),
  created_at: timestamp('created_at').notNull().defaultNow(),
  updated_at: timestamp('updated_at').notNull().defaultNow(),
}, (table) => ({
  uniqueTenantPeriod: unique('usage_counters_tenant_period_unique').on(table.tenant_id, table.period),
  tenantPeriodIdx: index('idx_usage_counters_tenant_period').on(table.tenant_id, table.period),
}));

// ============================================================================
// Livraisons de webhooks sortants
// ============================================================================

export const webhookDeliveries = pgTable('webhook_deliveries', {
  id: serial('id').primaryKey(),
  tenant_id: integer('tenant_id').notNull(),
  event: text('event').notNull(),
  payload: jsonb('payload').notNull().default({}),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  last_attempt_at: timestamp('last_attempt_at'),
  last_error: text('last_error'),
  created_at: timestamp('created_at').notNull().defaultNow(),
}, (table) => ({
  tenantIdx: index('idx_webhook_deliveries_tenant').on(table.tenant_id),
  statusIdx: index('idx_webhook_deliveries_status').on(table.status),
}));

// ============================================================================
// Fournisseurs IA
// ============================================================================

export const providers = pgTable('providers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  base_url: text('base_url'),
  api_key: text('api_key').notNull(),
  default_model: text('default_model').notNull(),
  is_active: boolean('is_active').notNull().default(true),
  created_at: timestamp('created_at').notNull().defaultNow(),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  tenantIdx: index('idx_providers_tenant').on(table.tenant_id),
}));

// ============================================================================
// Agents IA
// ============================================================================

export const agents = pgTable('agents', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description').notNull().default(''),
  role: text('role').notNull(),
  system_prompt: text('system_prompt').notNull(),
  provider_id: integer('provider_id'),
  model: text('model'),
  temperature: real('temperature').notNull().default(0.7),
  max_tokens: integer('max_tokens').notNull().default(2048),
  is_active: boolean('is_active').notNull().default(true),
  created_at: timestamp('created_at').notNull().defaultNow(),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  tenantIdx: index('idx_agents_tenant').on(table.tenant_id),
}));

// ============================================================================
// Types de documents
// ============================================================================

export const documentTypes = pgTable('document_types', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description').notNull().default(''),
  category: text('category').notNull().default('administratif'),
  icon: text('icon').notNull().default('📄'),
  regions: jsonb('regions').notNull().default([]),
  countries: jsonb('countries').notNull().default([]),
  credits_cost: real('credits_cost').notNull().default(5),
  fields: jsonb('fields').notNull().default([]),
  system_prompt: text('system_prompt').notNull().default(''),
  output_format: text('output_format').notNull().default('markdown'),
  language: text('language').notNull().default('fr'),
  writer_agent_id: integer('writer_agent_id'),
  reviewer_agent_id: integer('reviewer_agent_id'),
  localizer_agent_id: integer('localizer_agent_id'),
  is_active: boolean('is_active').notNull().default(true),
  created_at: timestamp('created_at').notNull().defaultNow(),
  template: text('template').notNull().default('letter'),
  template_config: jsonb('template_config').notNull().default({}),
  name_col: text('name_col').notNull().default(''),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  tenantIdx: index('idx_document_types_tenant').on(table.tenant_id),
}));

// ============================================================================
// Documents
// ============================================================================

export const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull(),
  document_type_id: integer('document_type_id'),
  title: text('title').notNull(),
  name: text('name').notNull().default(''),
  country: text('country'),
  region: text('region'),
  data: jsonb('data').notNull().default({}),
  status: text('status').notNull().default('draft'),
  content: text('content'),
  language: text('language').notNull().default('fr'),
  credits_charged: real('credits_charged').notNull().default(0),
  error: text('error'),
  created_at: timestamp('created_at').notNull().defaultNow(),
  updated_at: timestamp('updated_at').notNull().defaultNow(),
  conformity_score: real('conformity_score'),
  format_variant_id: integer('format_variant_id'),
  delivered_at: timestamp('delivered_at'),
  renewed_at: timestamp('renewed_at'),
  archived_at: timestamp('archived_at'),
  expires_at: timestamp('expires_at'),
  version: integer('version').notNull().default(0),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  userIdx: index('idx_documents_user').on(table.user_id),
  typeIdx: index('idx_documents_type').on(table.document_type_id),
  tenantIdx: index('idx_documents_tenant').on(table.tenant_id),
}));

// ============================================================================
// Credit packages
// ============================================================================

export const creditPackages = pgTable('credit_packages', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  credits: real('credits').notNull(),
  price: real('price').notNull(),
  badge: text('badge'),
  is_active: boolean('is_active').notNull().default(true),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  tenantIdx: index('idx_credit_packages_tenant').on(table.tenant_id),
}));

// ============================================================================
// Transactions
// ============================================================================

export const transactions = pgTable('transactions', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull(),
  amount: real('amount').notNull(),
  type: text('type').notNull(),
  reference: text('reference'),
  description: text('description').notNull(),
  created_at: timestamp('created_at').notNull().defaultNow(),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  userIdx: index('idx_transactions_user').on(table.user_id),
  tenantIdx: index('idx_transactions_tenant').on(table.tenant_id),
}));

// ============================================================================
// Settings (key/value)
// ============================================================================

export const settings = pgTable('settings', {
  key: text('key').notNull().primaryKey(),
  value: text('value').notNull(),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  tenantIdx: index('idx_settings_tenant').on(table.tenant_id),
}));

// ============================================================================
// Currencies
// ============================================================================

export const currencies = pgTable('currencies', {
  code: text('code').notNull().primaryKey(),
  name: text('name').notNull(),
  symbol: text('symbol').notNull(),
  position: text('position').notNull().default('after'),
  decimal_digits: integer('decimal_digits').notNull().default(2),
  is_active: boolean('is_active').notNull().default(true),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  tenantIdx: index('idx_currencies_tenant').on(table.tenant_id),
}));

// ============================================================================
// Rework refusals (harness verrouillé)
// ============================================================================

export const reworkRefusals = pgTable('rework_refusals', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull(),
  document_id: integer('document_id'),
  document_type_id: integer('document_type_id'),
  instruction: text('instruction').notNull(),
  reason: text('reason').notNull(),
  model: text('model'),
  created_at: timestamp('created_at').notNull().defaultNow(),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  userIdx: index('idx_rework_refusals_user').on(table.user_id),
  createdIdx: index('idx_rework_refusals_created').on(table.created_at),
  tenantIdx: index('idx_rework_refusals_tenant').on(table.tenant_id),
}));

// ============================================================================
// Notifications in-app
// ============================================================================

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull(),
  type: text('type').notNull(),
  ref_key: text('ref_key').notNull(),
  data: jsonb('data').notNull().default({}),
  read_at: timestamp('read_at'),
  created_at: timestamp('created_at').notNull().defaultNow(),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  userRefUnique: unique('notifications_user_ref_unique').on(table.user_id, table.ref_key),
  userIdx: index('idx_notifications_user_created').on(table.user_id, table.created_at),
  tenantIdx: index('idx_notifications_tenant').on(table.tenant_id),
}));

// ============================================================================
// Variants de format institutionnel
// ============================================================================

export const docFormatVariants = pgTable('doc_format_variants', {
  id: serial('id').primaryKey(),
  document_type_id: integer('document_type_id').notNull(),
  country: text('country'),
  region: text('region'),
  institution_kind: text('institution_kind').notNull().default('generic'),
  spec: jsonb('spec').notNull().default({}),
  verified: boolean('verified').notNull().default(false),
  source_url: text('source_url'),
  notes: text('notes').notNull().default(''),
  is_active: boolean('is_active').notNull().default(true),
  created_at: timestamp('created_at').notNull().defaultNow(),
  updated_at: timestamp('updated_at').notNull().defaultNow(),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  typeIdx: index('idx_format_variants_type').on(table.document_type_id),
  countryIdx: index('idx_format_variants_country').on(table.country),
  tenantIdx: index('idx_doc_format_variants_tenant').on(table.tenant_id),
}));

// ============================================================================
// Deliveries (boucle d'acceptation)
// ============================================================================

export const deliveries = pgTable('deliveries', {
  id: serial('id').primaryKey(),
  document_id: integer('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  user_id: integer('user_id').notNull(),
  format_variant_id: integer('format_variant_id'),
  accepted: boolean('accepted'),
  rejection_reason: text('rejection_reason'),
  details: text('details'),
  feedback_at: timestamp('feedback_at'),
  created_at: timestamp('created_at').notNull().defaultNow(),
  reminded_at: timestamp('reminded_at'),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  documentIdx: index('idx_deliveries_document').on(table.document_id),
  userIdx: index('idx_deliveries_user').on(table.user_id),
  variantIdx: index('idx_deliveries_variant').on(table.format_variant_id),
  tenantIdx: index('idx_deliveries_tenant').on(table.tenant_id),
}));

// ============================================================================
// Variant suggestions (enrichissement)
// ============================================================================

export const variantSuggestions = pgTable('variant_suggestions', {
  id: serial('id').primaryKey(),
  variant_id: integer('variant_id').notNull().references(() => docFormatVariants.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  value: text('value').notNull(),
  applied_by: integer('applied_by').notNull(),
  applied_at: timestamp('applied_at').notNull().defaultNow(),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  variantIdx: index('idx_variant_suggestions_variant').on(table.variant_id),
  tenantIdx: index('idx_variant_suggestions_tenant').on(table.tenant_id),
}));

// ============================================================================
// Payment orders (K-PAY)
// ============================================================================

export const paymentOrders = pgTable('payment_orders', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull(),
  package_id: integer('package_id').notNull(),
  kpay_payment_id: text('kpay_payment_id').unique(),
  kpay_tid: text('kpay_tid'),
  kpay_retailer_id: text('kpay_retailer_id'),
  amount: real('amount').notNull(),
  currency: text('currency').notNull(),
  phone_number: text('phone_number'),
  customer_name: text('customer_name'),
  status: text('status').notNull().default('pending'),
  webhook_received_at: timestamp('webhook_received_at'),
  webhook_payload: jsonb('webhook_payload'),
  metadata: jsonb('metadata').notNull().default({}),
  created_at: timestamp('created_at').notNull().defaultNow(),
  updated_at: timestamp('updated_at').notNull().defaultNow(),
  paid_at: timestamp('paid_at'),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  kpayIdIdx: index('idx_payment_orders_kpay_id').on(table.kpay_payment_id),
  userIdx: index('idx_payment_orders_user').on(table.user_id),
  statusIdx: index('idx_payment_orders_status').on(table.status),
  createdIdx: index('idx_payment_orders_created').on(table.created_at),
  tenantIdx: index('idx_payment_orders_tenant').on(table.tenant_id),
}));

// ============================================================================
// Audit logs
// ============================================================================

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id'),
  action: text('action').notNull(),
  target_type: text('target_type'),
  target_id: integer('target_id'),
  details: jsonb('details').notNull().default({}),
  ip_address: text('ip_address'),
  created_at: timestamp('created_at').notNull().defaultNow(),
  tenant_id: integer('tenant_id'),
}, (table) => ({
  userIdx: index('idx_audit_logs_user').on(table.user_id),
  actionIdx: index('idx_audit_logs_action').on(table.action),
  createdIdx: index('idx_audit_logs_created').on(table.created_at),
  tenantIdx: index('idx_audit_logs_tenant').on(table.tenant_id),
}));

// ============================================================================
// Document versions
// ============================================================================

export const documentVersions = pgTable('document_versions', {
  id: serial('id').primaryKey(),
  document_id: integer('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  tenant_id: integer('tenant_id'),
  version: integer('version').notNull(),
  content: text('content'),
  conformity_score: real('conformity_score'),
  format_variant_id: integer('format_variant_id'),
  source: text('source').notNull().default('generated'),
  created_at: timestamp('created_at').notNull().defaultNow(),
}, (table) => ({
  docIdx: index('idx_doc_versions_document').on(table.document_id, table.version),
  tenantIdx: index('idx_document_versions_tenant').on(table.tenant_id),
}));

// ============================================================================
// Refresh tokens (H6 sécurité)
// ============================================================================

export const refreshTokens = pgTable('refresh_tokens', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  token_hash: text('token_hash').notNull().unique(),
  expires_at: timestamp('expires_at').notNull(),
  created_at: timestamp('created_at').notNull().defaultNow(),
}, (table) => ({
  userIdx: index('idx_refresh_tokens_user').on(table.user_id),
  hashIdx: index('idx_refresh_tokens_hash').on(table.token_hash),
}));
