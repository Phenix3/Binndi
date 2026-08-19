import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { config } from '../config.js';
import { COUNTRIES, REGIONS } from './countries.js';
import { CURRENCIES } from './currencies.js';
import { seedAgents } from './seedAgents.js';
import { seedDocumentTypes } from './seedDocumentTypes.js';
import { seedFormatVariants } from './seedFormatVariants.js';

export function seed() {
  const adminCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (adminCount === 0) {
    const hash = bcrypt.hashSync(config.defaultAdminPassword, 10);
    db.prepare('INSERT INTO users (email, name, password_hash, role, credits, is_active) VALUES (?,?,?,?,?,1)').run(
      config.defaultAdminEmail,
      config.defaultAdminName,
      hash,
      'admin',
      500
    );
    db.prepare(`INSERT INTO transactions (user_id, amount, type, description) VALUES ((SELECT id FROM users WHERE email = ?), 500, 'bonus', 'Crédits initiaux de l’administrateur')`).run(
      config.defaultAdminEmail
    );
  }

  const providerCount = (db.prepare('SELECT COUNT(*) as c FROM providers').get() as { c: number }).c;
  if (providerCount === 0) {
    db.prepare(`INSERT INTO providers (name, type, base_url, api_key, default_model, is_active) VALUES (?,?,?,?,?,0)`).run(
      'OpenAI (compatible)',
      'openai',
      'https://api.openai.com/v1',
      '',
      'gpt-4o-mini'
    );
    db.prepare(`INSERT INTO providers (name, type, base_url, api_key, default_model, is_active) VALUES (?,?,?,?,?,0)`).run(
      'Anthropic Claude',
      'anthropic',
      null,
      '',
      'claude-3-5-haiku-latest'
    );
  }

  seedAgents();
  seedDocumentTypes();

  const pkgCount = (db.prepare('SELECT COUNT(*) as c FROM credit_packages').get() as { c: number }).c;
  if (pkgCount === 0) {
    const stmt = db.prepare('INSERT INTO credit_packages (name, description, credits, price, badge, is_active) VALUES (?,?,?,?,?,1)');
    stmt.run('Découverte', 'Pour tester l’outil et générer vos premiers documents.', 30, 4.9, null);
    stmt.run('Essentiel', 'Idéal pour une recherche d’emploi active.', 100, 14.9, 'Populaire');
    stmt.run('Professionnel', 'Pour les demandeurs fréquents et indépendants.', 250, 32.9, null);
    stmt.run('Agence', 'Pour les cabinets, agences et organisations.', 1000, 99.9, 'Meilleure valeur');
  }

  const settingsCount = (db.prepare('SELECT COUNT(*) as c FROM settings').get() as { c: number }).c;
  if (settingsCount === 0) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('site_name', 'AfroDocs');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('site_tagline', 'Vos documents administratifs rédigés par IA, adaptés aux réalités africaines.');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('currency', 'XOF');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('registration_bonus_credits', '10');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('min_credits_for_generation', '1');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('default_provider_id', '1');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('default_writer_agent_id', '1');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('default_reviewer_agent_id', '2');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('pricing_tiers', JSON.stringify([
      { min_credits: 0, unit_price: 0.15 },
      { min_credits: 100, unit_price: 0.12 },
      { min_credits: 500, unit_price: 0.09 },
    ]));
    // Keep country/region catalog in sync with code (informational table)
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('region_count', String(REGIONS.length));
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('country_count', String(COUNTRIES.length));

    // Paiement K-PAY (Approche A)
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('payment_mode', 'sandbox');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('kpay_enabled', '0');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('kpay_api_key', '');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('kpay_username', '');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('kpay_password', '');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('kpay_retailer_id', '');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('kpay_webhook_secret', '');
    db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run('kpay_default_provider', 'auto');
  }

  const currencyCount = (db.prepare('SELECT COUNT(*) as c FROM currencies').get() as { c: number }).c;
  if (currencyCount === 0) {
    const stmt = db.prepare('INSERT INTO currencies (code, name, symbol, position, decimal_digits, is_active) VALUES (?,?,?,?,?,?)');
    for (const c of CURRENCIES) stmt.run(c.code, c.name, c.symbol, c.position, c.decimal_digits, c.is_active ? 1 : 0);
  }

  // Migration : toute devise enregistrée qui n'est pas un code connu est remplacée par XOF (FCFA, devise par défaut)
  const currencyRow = db.prepare('SELECT value FROM settings WHERE key = \'currency\'').get() as { value: string } | undefined;
  if (currencyRow && !db.prepare('SELECT code FROM currencies WHERE code = ?').get(currencyRow.value)) {
    db.prepare('UPDATE settings SET value = ? WHERE key = \'currency\'').run('XOF');
  }

  const dtCount = (db.prepare('SELECT COUNT(*) as c FROM document_types').get() as { c: number }).c;
  if (dtCount === 0) {
    db.prepare(`UPDATE document_types SET is_active = 1`).run();
  }

  // Variants de format institutionnel de démonstration (conformité documentaire).
  seedFormatVariants();
}

export function resetAll() {
  const tables = ['transactions', 'documents', 'credit_packages', 'document_types', 'agents', 'providers', 'settings', 'users', 'currencies'];
  for (const t of tables) db.prepare(`DELETE FROM ${t}`).run();
  seed();
}
