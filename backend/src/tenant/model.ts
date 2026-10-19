import { db } from '../db.js';
import { tenants } from '../schema.js';
import { eq } from 'drizzle-orm';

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
  webhook_url: string | null;
  webhook_secret: string | null;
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

export async function createTenant(input: CreateTenantInput): Promise<Tenant> {
  const name = (input.name || '').trim();
  if (!name) throw new Error('name est requis');

  const slugError = validateSlug(input.slug || '');
  if (slugError) throw new Error(slugError);

  const slug = (input.slug || '').trim().toLowerCase();
  const existing = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug)).limit(1);
  if (existing[0]) throw new Error(`slug « ${slug} » est déjà utilisé`);

  const plan: TenantPlan = input.plan || 'trial';
  const quotas = PLAN_QUOTAS[plan] ?? PLAN_QUOTAS.trial;
  const quotaDocs = input.quota_documents_month ?? quotas.documents;
  const quotaCredits = input.quota_credits_month ?? quotas.credits;

  const result = await db.insert(tenants).values({
    name,
    slug,
    plan,
    status: plan === 'trial' ? 'trial' : 'trial',
    quota_documents_month: quotaDocs,
    quota_credits_month: quotaCredits,
    stripe_customer_id: null,
    webhook_url: null,
    webhook_secret: null,
  }).returning({ id: tenants.id });

  const tenant = await db.select().from(tenants).where(eq(tenants.id, result[0].id)).limit(1);
  return tenant[0] as unknown as Tenant;
}

// ---------- Requêtes ----------

export async function getTenantById(id: number): Promise<Tenant | null> {
  const row = await db.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  return (row[0] as unknown as Tenant) || null;
}

export async function getTenantBySlug(slug: string): Promise<Tenant | null> {
  const row = await db.select().from(tenants).where(eq(tenants.slug, slug)).limit(1);
  return (row[0] as unknown as Tenant) || null;
}

export async function listTenants(): Promise<Tenant[]> {
  const rows = await db.select().from(tenants).orderBy(tenants.created_at);
  return rows as unknown as Tenant[];
}

// ---------- Helpers ----------

export function isActiveTenant(tenant: Tenant): boolean {
  return tenant.status === 'trial' || tenant.status === 'active';
}
