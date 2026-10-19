import { Router } from 'express';
import { db } from '../../db.js';
import { tenants } from '../../schema.js';
import { usageCounters } from '../../schema.js';
import { eq, and } from 'drizzle-orm';

const router = Router();

function getTenantId(req: Parameters<Parameters<typeof router.get>[1]>[0]): number {
  return (req as unknown as { tenantId?: number }).tenantId!;
}

function getCurrentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

// GET /api/v1/usage — Consommation du mois en cours
router.get('/', async (req, res) => {
  const tenantId = getTenantId(req);
  const period = getCurrentPeriod();

  const tenant = await db.select({ quota_documents_month: tenants.quota_documents_month, quota_credits_month: tenants.quota_credits_month }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!tenant[0]) {
    return res.status(404).json({ error: 'Tenant introuvable' });
  }

  const usage = await db.select({ documents_used: usageCounters.documents_used, rework_used: usageCounters.rework_used, credits_used: usageCounters.credits_used }).from(usageCounters).where(and(eq(usageCounters.tenant_id, tenantId), eq(usageCounters.period, period))).limit(1);

  const u = usage[0];
  res.json({
    data: {
      period,
      documents_used: u?.documents_used ?? 0,
      documents_limit: tenant[0].quota_documents_month,
      documents_remaining: Math.max(0, tenant[0].quota_documents_month - (u?.documents_used ?? 0)),
      credits_used: u?.credits_used ?? 0,
      credits_limit: tenant[0].quota_credits_month,
      credits_remaining: Math.max(0, tenant[0].quota_credits_month - (u?.credits_used ?? 0)),
    },
  });
});

// GET /api/v1/usage/history — Historique des 12 derniers mois
router.get('/history', async (req, res) => {
  const tenantId = getTenantId(req);

  const history = await db.select({ period: usageCounters.period, documents_used: usageCounters.documents_used, rework_used: usageCounters.rework_used, credits_used: usageCounters.credits_used }).from(usageCounters).where(eq(usageCounters.tenant_id, tenantId)).orderBy(usageCounters.period).limit(12);

  res.json({ data: history });
});

export default router;
