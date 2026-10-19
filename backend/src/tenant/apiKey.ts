import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import type { ApiKey } from '../types.js';
import { apiKeys } from '../schema.js';
import { eq, and, isNull, desc } from 'drizzle-orm';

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
export async function generateApiKey(): Promise<CreatedApiKey> {
  const raw = KEY_PREFIX + crypto.randomBytes(KEY_BYTES).toString('hex');
  const keyHash = bcrypt.hashSync(raw, 10);
  const keyPrefix = raw.slice(0, KEY_PREFIX.length + 8); // ak_live_ + 8 chars

  const result = await db.insert(apiKeys).values({ tenant_id: 0, name: 'default', key_prefix: keyPrefix, key_hash: keyHash }).returning({ id: apiKeys.id });

  const apiKey = await db.select().from(apiKeys).where(eq(apiKeys.id, result[0].id)).limit(1);
  return { key: raw, apiKey: apiKey[0] as unknown as ApiKey };
}

/**
 * Génère une clé API pour un tenant spécifique.
 */
export async function createApiKey(tenantId: number, name: string): Promise<CreatedApiKey> {
  const raw = KEY_PREFIX + crypto.randomBytes(KEY_BYTES).toString('hex');
  const keyHash = bcrypt.hashSync(raw, 10);
  const keyPrefix = raw.slice(0, KEY_PREFIX.length + 8);

  const result = await db.insert(apiKeys).values({ tenant_id: tenantId, name, key_prefix: keyPrefix, key_hash: keyHash }).returning({ id: apiKeys.id });

  const apiKey = await db.select().from(apiKeys).where(eq(apiKeys.id, result[0].id)).limit(1);
  return { key: raw, apiKey: apiKey[0] as unknown as ApiKey };
}

/**
 * Vérifie une clé API brute. Retourne l'ApiKey si valide, null sinon.
 * Met à jour last_used_at.
 */
export async function verifyApiKey(rawKey: string): Promise<ApiKey | null> {
  if (!rawKey || !rawKey.startsWith(KEY_PREFIX)) return null;

  const prefix = rawKey.slice(0, KEY_PREFIX.length + 8);
  const candidates = await db.select().from(apiKeys).where(and(eq(apiKeys.key_prefix, prefix), isNull(apiKeys.revoked_at)));

  for (const candidate of candidates) {
    if (bcrypt.compareSync(rawKey, candidate.key_hash)) {
      await db.update(apiKeys).set({ last_used_at: new Date() }).where(eq(apiKeys.id, candidate.id));
      return candidate as unknown as ApiKey;
    }
  }
  return null;
}

export async function revokeApiKey(id: number): Promise<void> {
  await db.update(apiKeys).set({ revoked_at: new Date() }).where(eq(apiKeys.id, id));
}

export async function listApiKeys(tenantId: number): Promise<ApiKey[]> {
  const rows = await db.select({ id: apiKeys.id, tenant_id: apiKeys.tenant_id, name: apiKeys.name, key_prefix: apiKeys.key_prefix, last_used_at: apiKeys.last_used_at, revoked_at: apiKeys.revoked_at, created_at: apiKeys.created_at }).from(apiKeys).where(eq(apiKeys.tenant_id, tenantId)).orderBy(desc(apiKeys.created_at));
  return rows as unknown as ApiKey[];
}
