import { Router, type Request, type Response } from 'express';
import { db } from '../db.js';
import { COUNTRIES, REGIONS } from '../data/countries.js';
import { getSettings, getSetting, getCurrency } from '../services/settings.js';
import { requireAuth } from '../middleware/auth.js';
import { documentTypes, agents, providers, creditPackages, documents, users } from '../schema.js';
import { eq, desc, sql, and } from 'drizzle-orm';

const router = Router();

router.get('/regions', (_req: Request, res: Response) => {
  res.json({ regions: REGIONS });
});

router.get('/countries', async (_req: Request, res: Response) => {
  const withCurrency = await Promise.all(COUNTRIES.map(async (c) => ({
    ...c,
    currency: await getCurrency(c.currency_code),
  })));
  const byRegion = (code: string) => withCurrency.filter((c) => c.region === code);
  res.json({
    countries: withCurrency,
    grouped: REGIONS.map((r) => ({ ...r, countries: byRegion(r.code) })),
  });
});

router.get('/document-types', async (_req: Request, res: Response) => {
  const rows = await db.select({
    id: documentTypes.id,
    name: documentTypes.name,
    slug: documentTypes.slug,
    description: documentTypes.description,
    category: documentTypes.category,
    icon: documentTypes.icon,
    regions: documentTypes.regions,
    countries: documentTypes.countries,
    credits_cost: documentTypes.credits_cost,
    fields: documentTypes.fields,
    language: documentTypes.language,
    is_active: documentTypes.is_active,
  }).from(documentTypes).where(eq(documentTypes.is_active, true)).orderBy(documentTypes.category, documentTypes.name);
  const list = rows.map((r) => ({
    ...r,
    regions: typeof r.regions === 'string' ? JSON.parse(r.regions) : r.regions,
    countries: typeof r.countries === 'string' ? JSON.parse(r.countries) : r.countries,
    fields: typeof r.fields === 'string' ? JSON.parse(r.fields) : r.fields,
  }));
  res.json({ document_types: list });
});

router.get('/agents', async (_req: Request, res: Response) => {
  const rows = await db.select({
    id: agents.id,
    name: agents.name,
    slug: agents.slug,
    description: agents.description,
    role: agents.role,
    temperature: agents.temperature,
    max_tokens: agents.max_tokens,
    model: agents.model,
    provider_id: providers.id,
    provider_name: providers.name,
    provider_type: providers.type,
  }).from(agents).leftJoin(providers, eq(providers.id, agents.provider_id)).where(eq(agents.is_active, true)).orderBy(agents.id);
  res.json({ agents: rows });
});

router.get('/packages', async (_req: Request, res: Response) => {
  const rows = await db.select().from(creditPackages).where(eq(creditPackages.is_active, true)).orderBy(creditPackages.credits);
  res.json({ packages: rows });
});

router.get('/pricing', async (_req: Request, res: Response) => {
  const settings = await getSettings();
  const base = await getSetting('pricing_tiers');
  const packages = await db.select().from(creditPackages).where(eq(creditPackages.is_active, true)).orderBy(creditPackages.credits);
  res.json({
    currency: settings.currency,
    currency_info: settings.currency_info,
    pricing_tiers: settings.pricing_tiers,
    pricing_tiers_raw: base,
    packages,
  });
});

router.get('/dashboard', requireAuth, async (req: Request, res: Response) => {
  const { userId } = req as Request & { userId: number };
  const docs = await db.select({
    id: documents.id,
    title: documents.title,
    name: documents.name,
    status: documents.status,
    created_at: documents.created_at,
    type_name: documentTypes.name,
    type_icon: documentTypes.icon,
  }).from(documents).leftJoin(documentTypes, eq(documentTypes.id, documents.document_type_id)).where(eq(documents.user_id, userId)).orderBy(desc(documents.id)).limit(8);

  const countRow = await db.select({
    total: sql<number>`COUNT(*)`.mapWith(Number),
    generated: sql<number>`COALESCE(SUM(CASE WHEN status = 'generated' THEN 1 ELSE 0 END), 0)`.mapWith(Number),
  }).from(documents).where(eq(documents.user_id, userId));

  const creditsSpent = await db.select({
    spent: sql<number>`COALESCE(SUM(credits_charged), 0)`.mapWith(Number),
  }).from(documents).where(and(eq(documents.user_id, userId), eq(documents.status, 'generated')));

  const user = await db.select({ credits: users.credits }).from(users).where(eq(users.id, userId)).limit(1);

  res.json({
    documents: docs,
    stats: {
      total: countRow[0]?.total ?? 0,
      generated: countRow[0]?.generated ?? 0,
      credits_balance: user[0]?.credits ?? 0,
      credits_spent: creditsSpent[0]?.spent ?? 0,
    },
  });
});

export default router;
