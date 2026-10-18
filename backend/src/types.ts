import type { BlockKind } from './services/sections.js';

export type Role = 'admin' | 'user';

export interface User {
  id: number;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  credits: number;
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
  profile: Record<string, string>;
}

export type SafeUser = Omit<User, 'password_hash'>;

export interface Currency {
  code: string;
  name: string;
  symbol: string;
  position: 'before' | 'after';
  decimal_digits: number;
  is_active: boolean;
}

export interface Provider {
  id: number;
  name: string;
  type: 'openai' | 'anthropic';
  base_url: string | null;
  api_key: string;
  default_model: string;
  is_active: boolean;
  created_at: string;
}

export interface Agent {
  id: number;
  name: string;
  slug: string;
  description: string;
  role: string;
  system_prompt: string;
  provider_id: number | null;
  model: string | null;
  temperature: number;
  max_tokens: number;
  is_active: boolean;
  created_at: string;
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
  system_prompt: string;
  output_format: 'markdown' | 'plain';
  template: 'letter' | 'generic';
  template_config: TemplateConfig;
  language: string;
  writer_agent_id: number | null;
  reviewer_agent_id: number | null;
  localizer_agent_id: number | null;
  is_active: boolean;
  created_at: string;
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

export interface FieldOption {
  label: string;
  value: string;
}

export interface FieldConfig {
  name: string;
  label: string;
  type: FieldType;
  required: boolean;
  placeholder?: string;
  help?: string;
  options?: FieldOption[];
  default?: string;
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
  status: 'draft' | 'generating' | 'generated' | 'delivered' | 'renewed' | 'archived' | 'error';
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
  pricing_tiers: PricingTier[];
}

export interface PricingTier {
  min_credits: number;
  unit_price: number;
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

export interface ConformityReport {
  score: number;
  status: ConformityStatus;
  checks: ConformityCheck[];
  suggestions: string[];
  grounded_facts: string[];
}

export interface ConformitySummary {
  score: number;
  status: ConformityStatus;
  variant_name: string | null;
  verified: boolean;
}

export interface AuthenticatedRequest {
  userId: number;
  role: Role;
}

// ---------- Approche C : multi-tenant ----------

export type TenantPlan = 'trial' | 'starter' | 'pro' | 'enterprise';
export type TenantStatus = 'trial' | 'active' | 'suspended';
export type TenantRole = 'owner' | 'admin' | 'member';
export type TenantWebhookEvent = 'document.generated' | 'document.rework_refused' | 'document.delivered' | 'document.expired' | 'quota.threshold';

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

export interface TenantUser {
  tenant_id: number;
  user_id: number;
  role: TenantRole;
  created_at: string;
}

export interface ApiKey {
  id: number;
  tenant_id: number;
  name: string;
  key_prefix: string;
  key_hash: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface UsageCounter {
  id: number;
  tenant_id: number;
  period: string; // 'YYYY-MM'
  documents_used: number;
  rework_used: number;
  credits_used: number;
  created_at: string;
  updated_at: string;
}

export interface WebhookDelivery {
  id: number;
  tenant_id: number;
  event: string;
  payload: string;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  last_attempt_at: string | null;
  last_error: string | null;
  created_at: string;
}

// ---------- Boucle d'acceptation (B4) ----------

/** Motifs de rejet fermés (code verrouillé) — voir services/acceptance.ts. */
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

export interface DeliveryFeedbackInput {
  accepted: boolean;
  rejection_reason?: RejectionReason;
  details?: string;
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

// ---------- Enrichissement des variants depuis les rejets (B4, phase 3) ----------

/** Types de candidats de spec proposés depuis les motifs de rejet (écriture admin uniquement). */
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

export interface VariantSuggestion {
  id: number;
  variant_id: number;
  kind: EnrichmentKind;
  value: string;
  applied_by: number;
  applied_at: string;
}
