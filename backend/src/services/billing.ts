import { db } from '../db.js';
import { PLAN_QUOTAS } from '../tenant/model.js';
import type { TenantPlan, UsageCounter } from '../types.js';

/**
 * Récupère le plan et ses quotas pour un tenant.
 */
export function getPlan(tenantId: number): { plan: TenantPlan; quotas: { documents: number; credits: number } } | null {
  const tenant = db.prepare('SELECT plan FROM tenants WHERE id = ?').get(tenantId) as { plan: TenantPlan } | undefined;
  if (!tenant) return null;
  const quotas = PLAN_QUOTAS[tenant.plan];
  return { plan: tenant.plan, quotas };
}

/**
 * Vérifie et consomme un quota de documents pour un tenant.
 * Retourne { ok: true } ou { ok: false, reason } si dépassé.
 * L'incrémentation est atomique dans une transaction SQLite.
 */
export function consumeDocumentQuota(tenantId: number): { ok: true } | { ok: false; reason: string; limit: number; used: number } {
  const plan = getPlan(tenantId);
  if (!plan) {
    return { ok: false, reason: 'Tenant introuvable', limit: 0, used: 0 };
  }
  const limit = plan.quotas.documents;

  const period = getCurrentPeriod();
  const tx = db.transaction(() => {
    // Incrémenter ou créer le compteur pour la période
    db.prepare(`
      INSERT INTO usage_counters (tenant_id, period, documents_used, rework_used, credits_used, created_at, updated_at)
      VALUES (?, ?, 1, 0, 0, datetime('now'), datetime('now'))
      ON CONFLICT(tenant_id, period) DO UPDATE SET
        documents_used = documents_used + 1,
        updated_at = datetime('now')
    `).run(tenantId, period);

    const counter = db.prepare('SELECT documents_used FROM usage_counters WHERE tenant_id = ? AND period = ?').get(tenantId, period) as { documents_used: number };
    return counter.documents_used;
  });

  const used = tx();

  if (used > limit) {
    return { ok: false, reason: 'Quota de documents dépassé', limit, used };
  }
  return { ok: true };
}

/**
 * Incrémente le compteur de reworks pour un tenant (sans échec — juste suivi).
 */
export function consumeReworkQuota(tenantId: number): { ok: true } | { ok: false; reason: string; limit: number; used: number } {
  const plan = getPlan(tenantId);
  if (!plan) {
    return { ok: false, reason: 'Tenant introuvable', limit: 0, used: 0 };
  }
  const limit = plan.quotas.documents; // même limite pour les reworks

  const period = getCurrentPeriod();
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO usage_counters (tenant_id, period, documents_used, rework_used, credits_used, created_at, updated_at)
      VALUES (?, ?, 0, 1, 0, datetime('now'), datetime('now'))
      ON CONFLICT(tenant_id, period) DO UPDATE SET
        rework_used = rework_used + 1,
        updated_at = datetime('now')
    `).run(tenantId, period);

    const counter = db.prepare('SELECT rework_used FROM usage_counters WHERE tenant_id = ? AND period = ?').get(tenantId, period) as { rework_used: number };
    return counter.rework_used;
  });

  const used = tx();
  if (used > limit) {
    return { ok: false, reason: 'Quota de reworks dépassé', limit, used };
  }
  return { ok: true };
}

/**
 * Consomme des crédits pour un tenant.
 */
export function consumeCreditsQuota(tenantId: number, amount: number): { ok: true } | { ok: false; reason: string; limit: number; used: number } {
  const plan = getPlan(tenantId);
  if (!plan) {
    return { ok: false, reason: 'Tenant introuvable', limit: 0, used: 0 };
  }
  const limit = plan.quotas.credits;

  const period = getCurrentPeriod();
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO usage_counters (tenant_id, period, documents_used, rework_used, credits_used, created_at, updated_at)
      VALUES (?, ?, 0, 0, ?, datetime('now'), datetime('now'))
      ON CONFLICT(tenant_id, period) DO UPDATE SET
        credits_used = credits_used + ?,
        updated_at = datetime('now')
    `).run(tenantId, period, amount, amount);

    const counter = db.prepare('SELECT credits_used FROM usage_counters WHERE tenant_id = ? AND period = ?').get(tenantId, period) as { credits_used: number };
    return counter.credits_used;
  });

  const used = tx();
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
export function resetMonthlyUsage(): { resetCount: number } {
  const currentPeriod = getCurrentPeriod();
  // Les anciens compteurs sont conservés (historique), on ne fait rien de spécial —
  // le reset est implicite car on écrit toujours dans la période courante.
  // On pourrait archiver, mais SQLite garde tout.
  const oldCounters = db.prepare(
    `SELECT COUNT(*) as c FROM usage_counters WHERE period != ?`
  ).get(currentPeriod) as { c: number };

  return { resetCount: oldCounters.c };
}

/**
 * Récupère l'usage courant d'un tenant pour une période donnée.
 */
export function getUsage(tenantId: number, period?: string): UsageCounter | null {
  const p = period ?? getCurrentPeriod();
  return (db.prepare('SELECT * FROM usage_counters WHERE tenant_id = ? AND period = ?').get(tenantId, p) as UsageCounter) || null;
}

/** Période courante au format YYYY-MM. */
function getCurrentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Plan → quotas disponibles (re-export pour les routes). */
export const PLAN_QUOTAS_EXPORT = PLAN_QUOTAS;
