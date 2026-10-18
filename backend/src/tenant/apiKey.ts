import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import type { ApiKey } from '../types.js';

export interface CreatedApiKey {
  key: string;
  apiKey: ApiKey;
}

const KEY_PREFIX = 'ak_live_';
const KEY_BYTES = 32;

/**
 * Génère une clé API B2B : préfixe + 32 octets aléatoires en hex.
 * La clé brute n'est retournée qu'une seule fois — seul le hash bcrypt est stocké.
 */
export function generateApiKey(): CreatedApiKey {
  const raw = KEY_PREFIX + crypto.randomBytes(KEY_BYTES).toString('hex');
  const keyHash = bcrypt.hashSync(raw, 10);
  const keyPrefix = raw.slice(0, KEY_PREFIX.length + 8); // ak_live_ + 8 chars

  const result = db
    .prepare('INSERT INTO api_keys (tenant_id, name, key_prefix, key_hash) VALUES (?, ?, ?, ?)')
    .run(0, 'default', keyPrefix, keyHash); // tenant_id sera mis à jour par l'appelant

  const apiKey = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(Number(result.lastInsertRowid)) as ApiKey;
  return { key: raw, apiKey };
}

/**
 * Génère une clé API pour un tenant spécifique.
 */
export function createApiKey(tenantId: number, name: string): CreatedApiKey {
  const raw = KEY_PREFIX + crypto.randomBytes(KEY_BYTES).toString('hex');
  const keyHash = bcrypt.hashSync(raw, 10);
  const keyPrefix = raw.slice(0, KEY_PREFIX.length + 8);

  const result = db
    .prepare('INSERT INTO api_keys (tenant_id, name, key_prefix, key_hash) VALUES (?, ?, ?, ?)')
    .run(tenantId, name, keyPrefix, keyHash);

  const apiKey = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(Number(result.lastInsertRowid)) as ApiKey;
  return { key: raw, apiKey };
}

/**
 * Vérifie une clé API brute. Retourne l'ApiKey si valide, null sinon.
 * Met à jour last_used_at.
 */
export function verifyApiKey(rawKey: string): ApiKey | null {
  if (!rawKey || !rawKey.startsWith(KEY_PREFIX)) return null;

  const prefix = rawKey.slice(0, KEY_PREFIX.length + 8);
  const candidates = db
    .prepare('SELECT * FROM api_keys WHERE key_prefix = ? AND revoked_at IS NULL')
    .all(prefix) as ApiKey[];

  for (const candidate of candidates) {
    if (bcrypt.compareSync(rawKey, candidate.key_hash)) {
      db.prepare('UPDATE api_keys SET last_used_at = datetime(\'now\') WHERE id = ?').run(candidate.id);
      return candidate;
    }
  }
  return null;
}

export function revokeApiKey(id: number): void {
  db.prepare('UPDATE api_keys SET revoked_at = datetime(\'now\') WHERE id = ?').run(id);
}

export function listApiKeys(tenantId: number): ApiKey[] {
  return db
    .prepare('SELECT id, tenant_id, name, key_prefix, last_used_at, revoked_at, created_at FROM api_keys WHERE tenant_id = ? ORDER BY created_at DESC')
    .all(tenantId) as ApiKey[];
}
