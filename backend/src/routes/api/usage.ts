import { Router } from 'express';
import { db } from '../../db.js';

const router = Router();

function getTenantId(req: Parameters<Parameters<typeof router.get>[1]>[0]): number {
  return (req as unknown as { tenantId?: number }).tenantId!;
}

function getCurrentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

// GET /api/v1/usage — Consommation du mois en cours
router.get('/', (req, res) => {
  const tenantId = getTenantId(req);
  const period = getCurrentPeriod();

  const tenant = db.prepare('SELECT quota_documents_month, quota_credits_month FROM tenants WHERE id = ?').get(tenantId) as
    | { quota_documents_month: number; quota_credits_month: number }
    | undefined;
  if (!tenant) {
    return res.status(404).json({ error: 'Tenant introuvable' });
  }

  const usage = db
    .prepare('SELECT * FROM usage_counters WHERE tenant_id = ? AND period = ?')
    .get(tenantId, period) as { documents_used: number; rework_used: number; credits_used: number } | undefined;

  res.json({
    data: {
      period,
      documents_used: usage?.documents_used ?? 0,
      documents_limit: tenant.quota_documents_month,
      documents_remaining: Math.max(0, tenant.quota_documents_month - (usage?.documents_used ?? 0)),
      credits_used: usage?.credits_used ?? 0,
      credits_limit: tenant.quota_credits_month,
      credits_remaining: Math.max(0, tenant.quota_credits_month - (usage?.credits_used ?? 0)),
    },
  });
});

// GET /api/v1/usage/history — Historique des 12 derniers mois
router.get('/history', (req, res) => {
  const tenantId = getTenantId(req);

  const history = db
    .prepare(`
      SELECT period, documents_used, rework_used, credits_used
      FROM usage_counters
      WHERE tenant_id = ?
      ORDER BY period DESC
      LIMIT 12
    `)
    .all(tenantId) as Array<{ period: string; documents_used: number; rework_used: number; credits_used: number }>;

  res.json({ data: history });
});

export default router;
