import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { config } from '../config.js';
import { COUNTRIES, REGIONS } from './countries.js';
import { CURRENCIES } from './currencies.js';
import { seedAgents } from './seedAgents.js';
import { seedDocumentTypes } from './seedDocumentTypes.js';
import { seedFormatVariants } from './seedFormatVariants.js';
import { eq, gt, sql } from 'drizzle-orm';
import {
  users, providers, creditPackages, transactions, settings, currencies, documentTypes,
} from '../schema.js';

export async function seed(): Promise<void> {
  // Admin par défaut
  const adminCount = await db.select({ count: sql`count(*)` }).from(users);
  if (Number(adminCount[0]?.count) === 0) {
    const hash = bcrypt.hashSync(config.defaultAdminPassword, 10);
    await db.insert(users).values({
      email: config.defaultAdminEmail,
      name: config.defaultAdminName,
      password_hash: hash,
      role: 'admin',
      credits: 500,
      is_active: true,
    });
    const adminUser = await db.select({ id: users.id }).from(users).where(eq(users.email, config.defaultAdminEmail)).limit(1);
    if (adminUser[0]) {
      await db.insert(transactions).values({
        user_id: adminUser[0].id,
        amount: 500,
        type: 'bonus',
        description: 'Crédits initiaux de l’administrateur',
      });
    }
  }

  // Providers par défaut
  const providerCount = await db.select({ count: sql`count(*)` }).from(providers);
  if (Number(providerCount[0]?.count) === 0) {
    await db.insert(providers).values([
      {
        name: 'OpenAI (compatible)',
        type: 'openai',
        base_url: 'https://api.openai.com/v1',
        api_key: '',
        default_model: 'gpt-4o-mini',
        is_active: false,
      },
      {
        name: 'Anthropic Claude',
        type: 'anthropic',
        base_url: null,
        api_key: '',
        default_model: 'claude-3-5-haiku-latest',
        is_active: false,
      },
    ]);
  }

  await seedAgents();
  await seedDocumentTypes();

  // Credit packages par défaut
  const pkgCount = await db.select({ count: sql`count(*)` }).from(creditPackages).where(gt(creditPackages.price, 0));
  if (Number(pkgCount[0]?.count) === 0) {
    // Prix en FCFA, la devise par défaut (réglage `currency` ci-dessous).
    await db.insert(creditPackages).values([
      {
        name: 'Découverte',
        description: 'Pour tester l’outil et générer vos premiers documents.',
        credits: 30,
        price: 3200,
        is_active: true,
      },
      {
        name: 'Essentiel',
        description: 'Idéal pour une recherche d’emploi active.',
        credits: 100,
        price: 9800,
        badge: 'Populaire',
        is_active: true,
      },
      {
        name: 'Professionnel',
        description: 'Pour les demandeurs fréquents et indépendants.',
        credits: 250,
        price: 21600,
        is_active: true,
      },
      {
        name: 'Agence',
        description: 'Pour les cabinets, agences et organisations.',
        credits: 1000,
        price: 65500,
        badge: 'Meilleure valeur',
        is_active: true,
      },
    ]);
  }

  // Settings par défaut
  const settingsCount = await db.select({ count: sql`count(*)` }).from(settings);
  if (Number(settingsCount[0]?.count) === 0) {
    await db.insert(settings).values([
      { key: 'site_name', value: 'Binndi' },
      { key: 'site_tagline', value: 'Vos documents administratifs rédigés par IA, adaptés aux réalités africaines.' },
      { key: 'currency', value: 'XOF' },
      { key: 'registration_bonus_credits', value: '10' },
      { key: 'min_credits_for_generation', value: '1' },
      { key: 'default_provider_id', value: '1' },
      { key: 'default_writer_agent_id', value: '1' },
      { key: 'default_reviewer_agent_id', value: '2' },
      { key: 'pricing_tiers', value: JSON.stringify([{ min_credits: 0, unit_price: 0.15 }, { min_credits: 100, unit_price: 0.12 }, { min_credits: 500, unit_price: 0.09 }]) },
      { key: 'region_count', value: String(REGIONS.length) },
      { key: 'country_count', value: String(COUNTRIES.length) },
      { key: 'payment_mode', value: 'sandbox' },
      { key: 'kpay_enabled', value: '0' },
      { key: 'kpay_api_key', value: '' },
      { key: 'kpay_username', value: '' },
      { key: 'kpay_password', value: '' },
      { key: 'kpay_retailer_id', value: '' },
      { key: 'kpay_webhook_secret', value: '' },
      { key: 'kpay_default_provider', value: 'auto' },
    ]);
  }

  // Currencies par défaut
  const currencyCount = await db.select({ count: sql`count(*)` }).from(currencies);
  if (Number(currencyCount[0]?.count) === 0) {
    for (const c of CURRENCIES) {
      await db.insert(currencies).values({
        code: c.code,
        name: c.name,
        symbol: c.symbol,
        position: c.position,
        decimal_digits: c.decimal_digits,
        is_active: c.is_active,
      });
    }
  }

  // Migration : toute devise enregistrée qui n'est pas un code connu est remplacée par XOF
  const currencyRow = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, 'currency')).limit(1);
  if (currencyRow[0]) {
    const knownCurrency = await db.select({ code: currencies.code }).from(currencies).where(eq(currencies.code, currencyRow[0].value)).limit(1);
    if (!knownCurrency[0]) {
      await db.update(settings).set({ value: 'XOF' }).where(eq(settings.key, 'currency'));
    }
  }

  // Activer tous les document types
  const dtCount = await db.select({ count: sql`count(*)` }).from(documentTypes);
  if (Number(dtCount[0]?.count) > 0) {
    await db.update(documentTypes).set({ is_active: true });
  }

  // Variants de format institutionnel de démonstration
  await seedFormatVariants();
}

export async function resetAll(): Promise<void> {
  const tables = ['transactions', 'documents', 'credit_packages', 'document_types', 'agents', 'providers', 'settings', 'users', 'currencies'];
  for (const t of tables) {
    await db.execute(`TRUNCATE TABLE ${t} RESTART IDENTITY CASCADE`);
  }
  await seed();
}
