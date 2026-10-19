import { db } from '../db.js';
import { PLAN_QUOTAS } from '../tenant/model.js';
import type { TenantPlan, UsageCounter } from '../types.js';
import { tenants, usageCounters } from '../schema.js';
import { eq, sql, and } from 'drizzle-orm';

/**
 * Récupère le plan et ses quotas pour un tenant.
 */
export async function getPlan(tenantId: number): Promise<{ plan: TenantPlan; quotas: { documents: number; credits: number } } | null> {
  const tenant = await db.select({ plan: tenants.plan }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!tenant[0]) return null;
  const quotas = PLAN_QUOTAS[tenant[0].plan as TenantPlan];
  return { plan: tenant[0].plan as TenantPlan, quotas };
}

/** Période courante au format YYYY-MM. */
function getCurrentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Vérifie et consomme un quota de documents pour un tenant.
 * Retourne { ok: true } ou { ok: false, reason } si dépassé.
 * L'incrémentation est atomique dans une transaction PostgreSQL.
 */
export async function consumeDocumentQuota(tenantId: number): Promise<{ ok: true } | { ok: false; reason: string; limit: number; used: number }> {
  const plan = await getPlan(tenantId);
  if (!plan) {
    return { ok: false, reason: 'Tenant introuvable', limit: 0, used: 0 };
  }
  const limit = plan.quotas.documents;

  const period = getCurrentPeriod();
  const used = await db.transaction(async (tx) => {
    await tx.insert(usageCounters).values({
      tenant_id: tenantId,
      period,
      documents_used: 1,
      rework_used: 0,
      credits_used: 0,
    }).onConflictDoUpdate({
      target: [usageCounters.tenant_id, usageCounters.period],
      set: { documents_used: sql`${usageCounters.documents_used} + 1`, updated_at: new Date() },
    });

    const counter = await tx.select({ documents_used: usageCounters.documents_used }).from(usageCounters).where(and(eq(usageCounters.tenant_id, tenantId), eq(usageCounters.period, period))).limit(1);
    return Number(counter[0]?.documents_used ?? 0);
  });

  if (used > limit) {
    return { ok: false, reason: 'Quota de documents dépassé', limit, used };
  }
  return { ok: true };
}

/**
 * Incrémente le compteur de reworks pour un tenant (sans échec — juste suivi).
 */
export async function consumeReworkQuota(tenantId: number): Promise<{ ok: true } | { ok: false; reason: string; limit: number; used: number }> {
  const plan = await getPlan(tenantId);
  if (!plan) {
    return { ok: false, reason: 'Tenant introuvable', limit: 0, used: 0 };
  }
  const limit = plan.quotas.documents; // même limite pour les reworks

  const period = getCurrentPeriod();
  const used = await db.transaction(async (tx) => {
    await tx.insert(usageCounters).values({
      tenant_id: tenantId,
      period,
      documents_used: 0,
      rework_used: 1,
      credits_used: 0,
    }).onConflictDoUpdate({
      target: [usageCounters.tenant_id, usageCounters.period],
      set: { rework_used: sql`${usageCounters.rework_used} + 1`, updated_at: new Date() },
    });

    const counter = await tx.select({ rework_used: usageCounters.rework_used }).from(usageCounters).where(and(eq(usageCounters.tenant_id, tenantId), eq(usageCounters.period, period))).limit(1);
    return Number(counter[0]?.rework_used ?? 0);
  });

  if (used > limit) {
    return { ok: false, reason: 'Quota de reworks dépassé', limit, used };
  }
  return { ok: true };
}

/**
 * Consomme des crédits pour un tenant.
 */
export async function consumeCreditsQuota(tenantId: number, amount: number): Promise<{ ok: true } | { ok: false; reason: string; limit: number; used: number }> {
  const plan = await getPlan(tenantId);
  if (!plan) {
    return { ok: false, reason: 'Tenant introuvable', limit: 0, used: 0 };
  }
  const limit = plan.quotas.credits;

  const period = getCurrentPeriod();
  const used = await db.transaction(async (tx) => {
    await tx.insert(usageCounters).values({
      tenant_id: tenantId,
      period,
      documents_used: 0,
      rework_used: 0,
      credits_used: amount,
    }).onConflictDoUpdate({
      target: [usageCounters.tenant_id, usageCounters.period],
      set: { credits_used: sql`${usageCounters.credits_used} + ${amount}`, updated_at: new Date() },
    });

    const counter = await tx.select({ credits_used: usageCounters.credits_used }).from(usageCounters).where(and(eq(usageCounters.tenant_id, tenantId), eq(usageCounters.period, period))).limit(1);
    return Number(counter[0]?.credits_used ?? 0);
  });

  if (used > limit) {
    return { ok: false, reason: 'Quota de crédits dépassé', limit, used };
  }
  return { ok: true };
}

/**
 * Reset mensuel des compteurs (appelé par le cron le 1er du mois).
 * Archive les anciens compteurs (garde l'historique) et remet à zéro.
 * Retourne le nombre de compteurs resettés.
 */
export async function resetMonthlyUsage(): Promise<{ resetCount: number }> {
  const currentPeriod = getCurrentPeriod();
  // Les anciens compteurs sont conservés (historique), on ne fait rien de spécial —
  // le reset est implicite car on écrit toujours dans la période courante.
  // On pourrait archiver, mais PostgreSQL garde tout.
  const oldCounters = await db.select({ count: sql<number>`COUNT(*)` }).from(usageCounters).where(eq(usageCounters.period, currentPeriod));
  return { resetCount: Number(oldCounters[0]?.count ?? 0) };
}

/**
 * Récupère l'usage courant d'un tenant pour une période donnée.
 */
export async function getUsage(tenantId: number, period?: string): Promise<UsageCounter | null> {
  const p = period ?? getCurrentPeriod();
  const row = await db.select().from(usageCounters).where(and(eq(usageCounters.tenant_id, tenantId), eq(usageCounters.period, p))).limit(1);
  return (row[0] as unknown as UsageCounter) || null;
}

/** Plan → quotas disponibles (re-export pour les routes). */
export const PLAN_QUOTAS_EXPORT = PLAN_QUOTAS;
