import { Router, type Request, type Response } from 'express';
import { db } from '../db.js';
import { COUNTRIES, REGIONS } from '../data/countries.js';
import { getSettings, getSetting, getCurrency } from '../services/settings.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/regions', (_req: Request, res: Response) => {
  res.json({ regions: REGIONS });
});

router.get('/countries', (_req: Request, res: Response) => {
  const withCurrency = COUNTRIES.map((c) => ({
    ...c,
    currency: getCurrency(c.currency_code),
  }));
  const byRegion = (code: string) => withCurrency.filter((c) => c.region === code);
  res.json({
    countries: withCurrency,
    grouped: REGIONS.map((r) => ({ ...r, countries: byRegion(r.code) })),
  });
});

router.get('/document-types', (_req: Request, res: Response) => {
  const rows = db
    .prepare(
      `SELECT id, name, slug, description, category, icon, regions, countries, credits_cost, fields, language, is_active
       FROM document_types WHERE is_active = 1 ORDER BY category, name`
    )
    .all() as Record<string, unknown>[];
  const list = rows.map((r) => ({
    ...r,
    regions: JSON.parse(r.regions as string),
    countries: JSON.parse(r.countries as string),
    fields: JSON.parse(r.fields as string),
  }));
  res.json({ document_types: list });
});

router.get('/agents', (_req: Request, res: Response) => {
  const rows = db
    .prepare(
      `SELECT a.id, a.name, a.slug, a.description, a.role, a.temperature, a.max_tokens, a.model,
              p.id as provider_id, p.name as provider_name, p.type as provider_type
       FROM agents a LEFT JOIN providers p ON p.id = a.provider_id
       WHERE a.is_active = 1 ORDER BY a.id`
    )
    .all();
  res.json({ agents: rows });
});

router.get('/packages', (_req: Request, res: Response) => {
  const rows = db.prepare('SELECT * FROM credit_packages WHERE is_active = 1 ORDER BY credits ASC').all();
  res.json({ packages: rows });
});

router.get('/pricing', (_req: Request, res: Response) => {
  const settings = getSettings();
  const base = getSetting('pricing_tiers');
  res.json({
    currency: settings.currency,
    currency_info: settings.currency_info,
    pricing_tiers: settings.pricing_tiers,
    pricing_tiers_raw: base,
    packages: db.prepare('SELECT * FROM credit_packages WHERE is_active = 1 ORDER BY credits ASC').all(),
  });
});

router.get('/dashboard', requireAuth, (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const documents = db
    .prepare(
      `SELECT d.*, dt.name as type_name, dt.icon as type_icon FROM documents d
       LEFT JOIN document_types dt ON dt.id = d.document_type_id
       WHERE d.user_id = ? ORDER BY d.id DESC LIMIT 8`
    )
    .all(userId);
  const countRow = db
    .prepare('SELECT COUNT(*) as total, SUM(CASE WHEN status = \'generated\' THEN 1 ELSE 0 END) as generated FROM documents WHERE user_id = ?')
    .get(userId) as { total: number; generated: number };
  const creditsSpent = db
    .prepare('SELECT COALESCE(SUM(credits_charged), 0) as spent FROM documents WHERE user_id = ? AND status = \'generated\'')
    .get(userId) as { spent: number };
  const user = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as { credits: number } | undefined;
  res.json({
    documents,
    stats: {
      total: countRow.total,
      generated: countRow.generated,
      credits_balance: user?.credits ?? 0,
      credits_spent: creditsSpent.spent,
    },
  });
});

export default router;
