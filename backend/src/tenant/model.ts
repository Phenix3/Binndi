import { db } from '../db.js';

// ---------- Types ----------

export type TenantPlan = 'trial' | 'starter' | 'pro' | 'enterprise';
export type TenantStatus = 'trial' | 'active' | 'suspended';

export interface Tenant {
  id: number;
  name: string;
  slug: string;
  plan: TenantPlan;
  status: TenantStatus;
  quota_documents_month: number;
  quota_credits_month: number;
  stripe_customer_id: string | null;
  created_at: string;
}

export interface CreateTenantInput {
  name: string;
  slug: string;
  plan?: TenantPlan;
  quota_documents_month?: number;
  quota_credits_month?: number;
}

// ---------- Quotas par plan (valeurs par défaut) ----------

export const PLAN_QUOTAS: Record<TenantPlan, { documents: number; credits: number }> = {
  trial: { documents: 200, credits: 2000 },
  starter: { documents: 200, credits: 2000 },
  pro: { documents: 1000, credits: 10000 },
  enterprise: { documents: 999999, credits: 999999 },
};

const SLUG_MAX = 60;

function validateSlug(slug: string): string | null {
  if (!slug || typeof slug !== 'string') return 'slug est requis';
  const trimmed = slug.trim();
  if (trimmed.length < 2) return 'slug doit contenir au moins 2 caractères';
  if (trimmed.length > SLUG_MAX) return `slug ne peut pas dépasser ${SLUG_MAX} caractères`;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmed)) return 'slug ne peut contenir que des lettres minuscules, chiffres et tirets (commençant et finissant par une lettre ou un chiffre)';
  return null;
}

// ---------- Création ----------

export function createTenant(input: CreateTenantInput): Tenant {
  const name = (input.name || '').trim();
  if (!name) throw new Error('name est requis');

  const slugError = validateSlug(input.slug || '');
  if (slugError) throw new Error(slugError);

  const slug = (input.slug || '').trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM tenants WHERE slug = ?').get(slug);
  if (existing) throw new Error(`slug « ${slug} » est déjà utilisé`);

  const plan: TenantPlan = input.plan || 'trial';
  const quotas = PLAN_QUOTAS[plan] ?? PLAN_QUOTAS.trial;
  const quotaDocs = input.quota_documents_month ?? quotas.documents;
  const quotaCredits = input.quota_credits_month ?? quotas.credits;

  const result = db
    .prepare(
      `INSERT INTO tenants (name, slug, plan, status, quota_documents_month, quota_credits_month, stripe_customer_id)
       VALUES (?, ?, ?, ?, ?, ?, null)`
    )
    .run(name, slug, plan, plan === 'trial' ? 'trial' : 'trial', quotaDocs, quotaCredits);

  const tenant = db.prepare('SELECT * FROM tenants WHERE id = ?').get(result.lastInsertRowid) as Tenant;
  return tenant;
}

// ---------- Requêtes ----------

export function getTenantById(id: number): Tenant | null {
  return (db.prepare('SELECT * FROM tenants WHERE id = ?').get(id) as Tenant) || null;
}

export function getTenantBySlug(slug: string): Tenant | null {
  return (db.prepare('SELECT * FROM tenants WHERE slug = ?').get(slug) as Tenant) || null;
}

export function listTenants(): Tenant[] {
  return db.prepare('SELECT * FROM tenants ORDER BY created_at DESC').all() as Tenant[];
}

// ---------- Helpers ----------

export function isActiveTenant(tenant: Tenant): boolean {
  return tenant.status === 'trial' || tenant.status === 'active';
}
