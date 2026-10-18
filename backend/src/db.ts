import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

export const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  credits REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('openai','anthropic')),
  base_url TEXT,
  api_key TEXT NOT NULL,
  default_model TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  provider_id INTEGER,
  model TEXT,
  temperature REAL NOT NULL DEFAULT 0.7,
  max_tokens INTEGER NOT NULL DEFAULT 2048,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (provider_id) REFERENCES providers(id)
);

CREATE TABLE IF NOT EXISTS document_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'administratif',
  icon TEXT NOT NULL DEFAULT '📄',
  regions TEXT NOT NULL DEFAULT '[]',
  countries TEXT NOT NULL DEFAULT '[]',
  credits_cost REAL NOT NULL DEFAULT 5,
  fields TEXT NOT NULL DEFAULT '[]',
  system_prompt TEXT NOT NULL DEFAULT '',
  output_format TEXT NOT NULL DEFAULT 'markdown',
  language TEXT NOT NULL DEFAULT 'fr',
  writer_agent_id INTEGER,
  reviewer_agent_id INTEGER,
  localizer_agent_id INTEGER,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (writer_agent_id) REFERENCES agents(id),
  FOREIGN KEY (reviewer_agent_id) REFERENCES agents(id),
  FOREIGN KEY (localizer_agent_id) REFERENCES agents(id)
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  document_type_id INTEGER,
  title TEXT NOT NULL,
  country TEXT,
  region TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft',
  content TEXT,
  language TEXT NOT NULL DEFAULT 'fr',
  credits_charged REAL NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (document_type_id) REFERENCES document_types(id)
);

CREATE TABLE IF NOT EXISTS credit_packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  credits REAL NOT NULL,
  price REAL NOT NULL,
  badge TEXT,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('purchase','charge','refund','bonus')),
  reference TEXT,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS currencies (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  position TEXT NOT NULL DEFAULT 'after',
  decimal_digits INTEGER NOT NULL DEFAULT 2,
  is_active INTEGER NOT NULL DEFAULT 1
);

-- Journal d'audit des demandes de modification refusées par le harness verrouillé
-- (services/rework.ts). Chaque refus hors périmètre est enregistré pour auditer
-- l'efficacité des garde-fous.
CREATE TABLE IF NOT EXISTS rework_refusals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  document_id INTEGER,
  document_type_id INTEGER,
  instruction TEXT NOT NULL,
  reason TEXT NOT NULL,
  model TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL,
  FOREIGN KEY (document_type_id) REFERENCES document_types(id)
);

CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id);
CREATE INDEX IF NOT EXISTS idx_documents_type ON documents(document_type_id);
CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_rework_refusals_created ON rework_refusals(created_at);
CREATE INDEX IF NOT EXISTS idx_rework_refusals_user ON rework_refusals(user_id);

-- Notifications in-app (destinées aux administrateurs) : alerte quand un compte
-- passe en statut « Averti » ou que son délai de grâce approche de l'expiration.
-- ref_key permet la déduplication : (user_id, ref_key) est unique, une alerte
-- donnée (type + cible + cycle d'avertissement) n'est créée qu'une seule fois.
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  ref_key TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_user_ref ON notifications(user_id, ref_key);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at);

-- Variants de format institutionnel par (type de document × pays × type d'institution).
-- DONNÉE (édition admin) : le spec décrit les écarts de dimensions attendus par l'administration
-- (destinataire, formule de politesse, mentions obligatoires, pièces jointes). Les RÈGLES de
-- validation restent dans services/conformity.ts (code verrouillé, jamais configurable).
CREATE TABLE IF NOT EXISTS doc_format_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_type_id INTEGER NOT NULL,
  country TEXT,
  region TEXT,
  institution_kind TEXT NOT NULL DEFAULT 'generic',
  spec TEXT NOT NULL DEFAULT '{}',
  verified INTEGER NOT NULL DEFAULT 0,
  source_url TEXT,
  notes TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (document_type_id) REFERENCES document_types(id)
);

CREATE INDEX IF NOT EXISTS idx_format_variants_type ON doc_format_variants(document_type_id);
CREATE INDEX IF NOT EXISTS idx_format_variants_country ON doc_format_variants(country);

-- Boucle d'acceptation (B4) : une ligne par remise effective du document (délivrance OU
-- renouvellement, chaque période de validité = une remise). Le verdict post-livraison
-- (accepted + motif fermé) alimente le KPI « documents acceptés / documents générés ».
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  format_variant_id INTEGER,
  accepted INTEGER,
  rejection_reason TEXT,
  details TEXT,
  feedback_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (format_variant_id) REFERENCES doc_format_variants(id)
);

CREATE INDEX IF NOT EXISTS idx_deliveries_document ON deliveries(document_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_user ON deliveries(user_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_variant ON deliveries(format_variant_id);

-- Audit des enrichissements de variants (B4 phase 3) : chaque suggestion appliquée
-- par un admin est tracée (qui, quoi, quand). L'écriture dans doc_format_variants
-- reste TOUJOURS une décision humaine — cette table est la trace, jamais la source.
CREATE TABLE IF NOT EXISTS variant_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variant_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mention','attachment','recipient','closing')),
  value TEXT NOT NULL,
  applied_by INTEGER NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (variant_id) REFERENCES doc_format_variants(id) ON DELETE CASCADE,
  FOREIGN KEY (applied_by) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_variant_suggestions_variant ON variant_suggestions(variant_id);

-- Paiements réels (Approche A - K-PAY) : chaque achat de crédits via Mobile Money/carté.
CREATE TABLE IF NOT EXISTS payment_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  package_id INTEGER NOT NULL,
  kpay_payment_id TEXT UNIQUE,
  kpay_tid TEXT,
  kpay_retailer_id TEXT,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  phone_number TEXT,
  customer_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'succeeded', 'failed', 'cancelled')),
  webhook_received_at TEXT,
  webhook_payload TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (package_id) REFERENCES credit_packages(id)
);

CREATE INDEX IF NOT EXISTS idx_payment_orders_kpay_id ON payment_orders(kpay_payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_user ON payment_orders(user_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_status ON payment_orders(status);
CREATE INDEX IF NOT EXISTS idx_payment_orders_created ON payment_orders(created_at);

-- Audit logging (Phase 2 sécurité) : trace structurée des actions critiques.
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,           -- admin qui a fait l'action (NULL = système)
  action TEXT NOT NULL,      -- 'user.block', 'settings.update', etc.
  target_type TEXT,          -- 'user', 'document', 'settings', etc.
  target_id INTEGER,
  details TEXT NOT NULL DEFAULT '{}', -- JSON : ce qui a changé
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);

`);

// ============================================================================
// Approche C : plateforme B2B multi-tenant
// ============================================================================

db.exec(`
-- Tenants (institutions clientes : écoles, agences, ministères…)
CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'trial' CHECK (plan IN ('trial','starter','pro','enterprise')),
  status TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','suspended')),
  quota_documents_month INTEGER NOT NULL DEFAULT 200,
  quota_credits_month INTEGER NOT NULL DEFAULT 2000,
  stripe_customer_id TEXT,
  webhook_url TEXT,
  webhook_secret TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Utilisateurs rattachés à un tenant (un user peut appartenir à plusieurs tenants)
CREATE TABLE IF NOT EXISTS tenant_users (
  tenant_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tenant_users_user ON tenant_users(user_id);

-- Clés API B2B (authentification par Bearer, pas de cookie/JWT)
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_api_keys_tenant ON api_keys(tenant_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_prefix ON api_keys(key_prefix);

-- Compteurs d'usage mensuel (quotas par tenant)
CREATE TABLE IF NOT EXISTS usage_counters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  period TEXT NOT NULL, -- 'YYYY-MM'
  documents_used INTEGER NOT NULL DEFAULT 0,
  rework_used INTEGER NOT NULL DEFAULT 0,
  credits_used REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tenant_id, period),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_usage_counters_tenant_period ON usage_counters(tenant_id, period);

-- Livraisons de webhooks sortants (callbacks vers le tenant)
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  event TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_tenant ON webhook_deliveries(tenant_id);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status ON webhook_deliveries(status);
`);

// ============================================================================
// Isolation multi-tenant : colonne tenant_id sur les tables métier
// Mode « tenant_mode = off » (défaut) : les colonnes existent mais restent NULL —
// tout le code existant continue de fonctionner sans modification.
// ============================================================================

function columnExists(table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return cols.some((c) => c.name === column);
}

const TENANT_ID_TABLES = [
  'users',
  'documents',
  'document_types',
  'providers',
  'agents',
  'credit_packages',
  'transactions',
  'settings',
  'currencies',
  'rework_refusals',
  'notifications',
  'doc_format_variants',
  'deliveries',
  'variant_suggestions',
  'payment_orders',
  'audit_logs',
];

for (const table of TENANT_ID_TABLES) {
  if (columnExists(table, 'tenant_id')) continue;
  db.exec(`ALTER TABLE ${table} ADD COLUMN tenant_id INTEGER`);
}

// Index sur tenant_id pour les tables les plus interrogées
for (const table of ['documents', 'document_types', 'providers', 'settings', 'transactions', 'audit_logs']) {
  const idxName = `idx_${table}_tenant`;
  db.exec(`CREATE INDEX IF NOT EXISTS ${idxName} ON ${table}(tenant_id)`);
}

if (!columnExists('users', 'profile')) {
  db.exec(`ALTER TABLE users ADD COLUMN profile TEXT NOT NULL DEFAULT '{}'`);
}

if (!columnExists('document_types', 'template')) {
  db.exec(`ALTER TABLE document_types ADD COLUMN template TEXT NOT NULL DEFAULT 'letter'`);
}

if (!columnExists('document_types', 'template_config')) {
  db.exec(`ALTER TABLE document_types ADD COLUMN template_config TEXT NOT NULL DEFAULT '{}'`);
}

if (!columnExists('documents', 'name')) {
  db.exec(`ALTER TABLE documents ADD COLUMN name TEXT NOT NULL DEFAULT ''`);
}

// Blocage/sanction : motif et date du dernier blocage (manuel ou automatique via le seuil de refus du harness).
if (!columnExists('users', 'blocked_at')) {
  db.exec(`ALTER TABLE users ADD COLUMN blocked_at TEXT`);
}

if (!columnExists('users', 'block_reason')) {
  db.exec(`ALTER TABLE users ADD COLUMN block_reason TEXT`);
}

// Délai de grâce avant blocage automatique : date d'envoi de l'e-mail d'avertissement (une seule fois).
if (!columnExists('users', 'rework_warned_at')) {
  db.exec(`ALTER TABLE users ADD COLUMN rework_warned_at TEXT`);
}

// Délai de grâce : compteur de refus comptabilisés dans la fenêtre d'avertissement
// courante (remis à zéro à l'avertissement, à l'expiration du délai et à la réactivation).
if (!columnExists('users', 'rework_grace_count')) {
  db.exec(`ALTER TABLE users ADD COLUMN rework_grace_count INTEGER NOT NULL DEFAULT 0`);
}

// Version de session (C2 sécurité) : incrémentée à chaque blocage ou changement de mot de passe.
// Le JWT contient token_version ; une différence avec la DB invalide la session immédiatement.
if (!columnExists('users', 'token_version')) {
  db.exec(`ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1`);
}

// H5 sécurité : verrouillage de compte après tentatives échouées.
if (!columnExists('users', 'failed_login_attempts')) {
  db.exec(`ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0`);
}
if (!columnExists('users', 'locked_until')) {
  db.exec(`ALTER TABLE users ADD COLUMN locked_until TEXT`);
}

// Conformité documentaire : score et variant de format appliqués à la dernière génération/modification.
if (!columnExists('documents', 'conformity_score')) {
  db.exec(`ALTER TABLE documents ADD COLUMN conformity_score REAL`);
}

if (!columnExists('documents', 'format_variant_id')) {
  db.exec(`ALTER TABLE documents ADD COLUMN format_variant_id INTEGER`);
}

// Cycle de vie (B3) : dates de délivrance / renouvellement / archivage, expiration et version courante.
if (!columnExists('documents', 'delivered_at')) {
  db.exec(`ALTER TABLE documents ADD COLUMN delivered_at TEXT`);
}

if (!columnExists('documents', 'renewed_at')) {
  db.exec(`ALTER TABLE documents ADD COLUMN renewed_at TEXT`);
}

if (!columnExists('documents', 'archived_at')) {
  db.exec(`ALTER TABLE documents ADD COLUMN archived_at TEXT`);
}

if (!columnExists('documents', 'expires_at')) {
  db.exec(`ALTER TABLE documents ADD COLUMN expires_at TEXT`);
}

if (!columnExists('documents', 'version')) {
  db.exec(`ALTER TABLE documents ADD COLUMN version INTEGER NOT NULL DEFAULT 0`);
}

// Relance du sondage d'acceptation (B4 phase 3) : date du (seul) e-mail de relance
// envoyé pour une remise sans verdict — NULL = jamais relancée, une relance max (D1).
if (!columnExists('deliveries', 'reminded_at')) {
  db.exec(`ALTER TABLE deliveries ADD COLUMN reminded_at TEXT`);
}

db.exec(`
CREATE TABLE IF NOT EXISTS document_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  tenant_id INTEGER,
  version INTEGER NOT NULL,
  content TEXT,
  conformity_score REAL,
  format_variant_id INTEGER,
  source TEXT NOT NULL DEFAULT 'generated', -- generated | rework | renewed | restore
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_doc_versions_document ON document_versions(document_id, version);
`);

if (!columnExists('document_versions', 'tenant_id')) {
  db.exec('ALTER TABLE document_versions ADD COLUMN tenant_id INTEGER');
}

// H6 sécurité : refresh tokens pour rotation des sessions.
// Access token (cookie) : 15 min. Refresh token (cookie séparé) : 30 jours, rotation à chaque usage.
db.exec(`
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_hash ON refresh_tokens(token_hash);
`);
