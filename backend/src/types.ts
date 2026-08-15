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
  status: 'draft' | 'generating' | 'generated' | 'error';
  content: string | null;
  language: string;
  credits_charged: number;
  error: string | null;
  created_at: string;
  updated_at: string;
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

export interface AuthenticatedRequest {
  userId: number;
  role: Role;
}
