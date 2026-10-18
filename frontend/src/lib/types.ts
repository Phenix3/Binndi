import type { BlockKind } from './sections';

export type Role = 'admin' | 'user';

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  credits: number;
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
  profile?: Record<string, string>;
}

export interface Currency {
  code: string;
  name: string;
  symbol: string;
  position: 'before' | 'after';
  decimal_digits: number;
  is_active: boolean;
}

export interface Settings {
  site_name: string;
  site_tagline: string;
  default_provider_id: number | null;
  default_writer_agent_id: number | null;
  default_reviewer_agent_id: number | null;
  registration_bonus_credits: number;
  min_credits_for_generation: number;
  rework_refusal_block_threshold: number;
  rework_refusal_grace_refusals: number;
  rework_refusal_grace_days: number;
  rework_refusal_grace_alert_days: number;
  conformity_autofix: boolean;
  acceptance_reminder_days: number;
  mail_enabled: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_user: string;
  smtp_from: string;
  currency: string;
  currency_info: Currency | null;
  pricing_tiers: { min_credits: number; unit_price: number }[];
}

export interface PublicConfig {
  site_name: string;
  site_tagline: string;
  currency: string;
  currency_info: Currency | null;
  registration_bonus_credits: number;
  pricing_tiers: { min_credits: number; unit_price: number }[];
}

export interface Region {
  code: string;
  name: string;
  description: string;
}

export interface Country {
  name: string;
  region: string;
  language: string;
  currency_code: string;
  currency?: Currency | null;
}

export type FontFamily = 'serif' | 'sans';

export interface TemplateConfig {
  font: {
    family: FontFamily;
    size: number; // points (pt)
    line_height: number;
  };
  block_order: BlockKind[];
  margins_mm: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
}

export type FieldType = 'text' | 'textarea' | 'select' | 'date' | 'number';

export interface FieldConfig {
  name: string;
  label: string;
  type: FieldType;
  required: boolean;
  placeholder?: string;
  help?: string;
  options?: { label: string; value: string }[];
  default?: string;
}

export interface DocumentType {
  id: number;
  name: string;
  slug: string;
  description: string;
  category: string;
  icon: string;
  regions: string[];
  countries: string[];
  credits_cost: number;
  fields: FieldConfig[];
  template: 'letter' | 'generic';
  template_config?: TemplateConfig;
  language: string;
  is_active: boolean;
}

export type DocStatus = 'draft' | 'generating' | 'generated' | 'delivered' | 'renewed' | 'archived' | 'error';

export type DocumentVersionSource = 'generated' | 'rework' | 'renewed' | 'restore';

export interface DocumentVersion {
  id: number;
  document_id: number;
  version: number;
  content: string | null;
  conformity_score: number | null;
  format_variant_id: number | null;
  source: DocumentVersionSource;
  created_at: string;
}

export interface Document {
  id: number;
  user_id: number;
  document_type_id: number;
  title: string;
  name: string;
  country: string | null;
  region: string | null;
  data: Record<string, unknown>;
  status: DocStatus;
  content: string | null;
  language: string;
  credits_charged: number;
  error: string | null;
  created_at: string;
  updated_at: string;
  conformity_score: number | null;
  format_variant_id: number | null;
  delivered_at: string | null;
  renewed_at: string | null;
  archived_at: string | null;
  expires_at: string | null;
  version: number;
}

export type InstitutionKind = 'generic' | 'mairie' | 'prefecture' | 'universite' | 'employeur' | 'banque';

export interface FormatVariantSpec {
  recipient?: string;
  closing?: string;
  closing_register?: string;
  required_mentions: string[];
  attachments: string[];
  subject_prefix?: string;
  content_overrides?: Record<string, unknown>;
}

export interface FormatVariant {
  id: number;
  document_type_id: number;
  type_name?: string;
  country: string | null;
  region: string | null;
  institution_kind: InstitutionKind;
  spec: FormatVariantSpec;
  verified: boolean;
  source_url: string | null;
  notes: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type ConformitySeverity = 'error' | 'warning';

export interface ConformityCheck {
  id: string;
  label: string;
  passed: boolean;
  severity: ConformitySeverity;
}

export type ConformityStatus = 'conform' | 'warning' | 'nonconform';

export interface ConformitySummary {
  score: number;
  status: ConformityStatus;
  variant_name: string | null;
  verified: boolean;
}

export interface DocumentListItem {
  id: number;
  title: string;
  name: string;
  status: DocStatus;
  country: string | null;
  region: string | null;
  language: string;
  credits_charged: number;
  created_at: string;
  updated_at: string;
  delivered_at: string | null;
  renewed_at: string | null;
  archived_at: string | null;
  expires_at: string | null;
  version: number;
  type_name: string;
  type_icon: string;
  type_slug: string;
}

export interface Agent {
  id: number;
  name: string;
  slug: string;
  description: string;
  role: 'writer' | 'reviewer' | 'localizer';
  system_prompt: string;
  provider_id: number | null;
  model: string | null;
  temperature: number;
  max_tokens: number;
  is_active: boolean;
  provider_name?: string | null;
}

export interface Provider {
  id: number;
  name: string;
  type: 'openai' | 'anthropic';
  base_url: string | null;
  default_model: string;
  is_active: boolean;
  created_at: string;
  has_key?: number;
}

export interface CreditPackage {
  id: number;
  name: string;
  description: string;
  credits: number;
  price: number;
  badge: string | null;
  is_active: boolean;
}

export interface Transaction {
  id: number;
  user_id: number;
  amount: number;
  type: 'purchase' | 'charge' | 'refund' | 'bonus';
  reference: string | null;
  description: string;
  created_at: string;
}

// ---------- Boucle d'acceptation (B4) ----------

export const REJECTION_REASONS = ['structure', 'mentions', 'destinataire', 'registre', 'pieces', 'autre'] as const;

export type RejectionReason = (typeof REJECTION_REASONS)[number];

export interface Delivery {
  id: number;
  document_id: number;
  user_id: number;
  format_variant_id: number | null;
  accepted: boolean | null;
  rejection_reason: RejectionReason | null;
  details: string | null;
  feedback_at: string | null;
  created_at: string;
}

export interface AcceptanceGroup {
  key: string;
  label: string;
  total: number;
  answered: number;
  accepted: number;
  rejected: number;
  acceptance_rate: number;
}

export interface AcceptanceStats {
  total: number;
  answered: number;
  accepted: number;
  rejected: number;
  acceptance_rate: number;
  by_type: AcceptanceGroup[];
  by_country: AcceptanceGroup[];
  by_variant: AcceptanceGroup[];
  rejection_reasons: { reason: RejectionReason | 'none'; count: number }[];
}

export interface RecentRejection {
  id: number;
  user_name: string;
  user_email: string;
  document_id: number;
  doc_title: string;
  type_name: string;
  country: string | null;
  rejection_reason: RejectionReason | null;
  details: string | null;
  feedback_at: string;
}

// ---------- Enrichissement des variants depuis les rejets (B4, phase 3) ----------

export type EnrichmentKind = 'mention' | 'attachment' | 'recipient' | 'closing';

export interface VariantCandidate {
  kind: EnrichmentKind;
  value: string;
  frequency: number;
  already_applied: boolean;
}

export interface EnrichmentSample {
  details: string;
  feedback_at: string;
}

export interface VariantEnrichmentGroup {
  variant_id: number | null;
  document_type_id: number;
  type_name: string | null;
  country: string | null;
  region: string | null;
  institution_kind: InstitutionKind | null;
  verified: boolean;
  is_active: boolean;
  total_rejections: number;
  by_reason: { reason: RejectionReason; count: number }[];
  candidates: VariantCandidate[];
  samples: EnrichmentSample[];
}

// ---------- Paiements (Approche A - K-PAY) ----------

export type PaymentStatusType = 'pending' | 'processing' | 'succeeded' | 'failed' | 'cancelled';

export interface PaymentInitiateResponse {
  orderId: number;
  kpayRefId: string;
  status: 'pending' | 'redirect';
  paymentUrl?: string;
  amount: number;
  currency: string;
}

export interface PaymentStatus {
  orderId: number;
  status: PaymentStatusType;
  kpayRefId: string;
  amount: number;
  currency: string;
  paidAt?: string;
}

export interface PaymentOrder {
  id: number;
  user_id: number;
  package_id: number;
  kpay_payment_id: string | null;
  amount: number;
  currency: string;
  phone_number: string | null;
  status: PaymentStatusType;
  created_at: string;
  paid_at: string | null;
  user_email?: string;
  user_name?: string;
  package_name?: string;
  package_credits?: number;
}

export interface PaymentStats {
  totalCollected: number;
  successRate: number;
  totalOrders: number;
  successfulOrders: number;
  pendingOrders: number;
  failedOrders: number;
  byCountry: Record<string, { count: number; total: number }>;
  byProvider: Record<string, { count: number; total: number }>;
}

export interface AuditLog {
  id: number;
  user_id: number | null;
  action: string;
  target_type: string | null;
  target_id: number | null;
  details: string;
  ip_address: string | null;
  created_at: string;
  user_name: string | null;
  user_email: string | null;
}

// ---------- Tenant (Approche C — B2B) ----------

export type TenantPlan = 'trial' | 'starter' | 'pro' | 'enterprise';
export type TenantStatus = 'trial' | 'active' | 'suspended';
export type TenantRole = 'owner' | 'admin' | 'member';

export interface Tenant {
  id: number;
  name: string;
  slug: string;
  plan: TenantPlan;
  status: TenantStatus;
  quota_documents_month: number;
  quota_credits_month: number;
  stripe_customer_id: string | null;
  webhook_url: string | null;
  webhook_secret: string | null;
  created_at: string;
}

export interface TenantMembership {
  tenant_id: number;
  user_id: number;
  role: TenantRole;
}

export interface TenantLoginResponse {
  user: User;
  tenant: Tenant & { role: TenantRole };
  apiKey: string;
}

export interface TenantUsage {
  period: string;
  plan: TenantPlan;
  documents: { used: number; limit: number; remaining: number };
  reworks: { used: number; limit: number };
  credits: { used: number; limit: number; remaining: number };
}

export interface TenantUsageHistoryItem {
  period: string;
  documents_used: number;
  rework_used: number;
  credits_used: number;
}

export interface TenantApiKey {
  id: number;
  name: string;
  key_prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface TenantDocument {
  id: number;
  title: string;
  name: string;
  status: DocStatus;
  document_type_id: number;
  document_type_name?: string;
  country: string | null;
  region: string | null;
  language: string;
  credits_charged: number;
  conformity_score: number | null;
  delivered_at: string | null;
  expires_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface CreateTenantDocumentInput {
  document_type_id: number;
  title?: string;
  country?: string;
  region?: string;
  language?: string;
  data: Record<string, unknown>;
}

export interface TenantFormatVariant {
  id: number;
  document_type_id: number;
  tenant_id: number;
  country: string | null;
  region: string | null;
  institution_kind: InstitutionKind;
  spec: FormatVariantSpec;
  verified: boolean;
  source_url: string | null;
  notes: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreateTenantFormatVariantInput {
  document_type_id: number;
  country?: string | null;
  region?: string | null;
  institution_kind?: InstitutionKind;
  spec?: FormatVariantSpec;
  verified?: boolean;
  source_url?: string | null;
  notes?: string;
  is_active?: boolean;
}

export interface WebhookDelivery {
  id: number;
  event: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
}
