import type { Request } from 'express';
import { getTenantById } from './model.js';
import type { Tenant } from './model.js';

export interface TenantRequest extends Request {
  tenantId?: number;
  tenant?: Tenant;
}

/**
 * Résout et charge le tenant sur la requête, selon le mode de configuration :
 *  - `tenant_mode = off` : comportement mono-tenant inchangé (pas de tenant injecté) ;
 *  - `tenant_mode = on` : un tenantId est obligatoire (fourni par le caller ou l'auth API).
 *
 * Ne lève jamais : si le tenant_id est invalide, injecte `undefined` et laisse le
 * middleware d'authentification (apiAuth) produire le 401/403 approprié.
 */
export async function attachTenant(req: TenantRequest, tenantId?: number): Promise<void> {
  if (!tenantId) return;
  const tenant = await getTenantById(tenantId);
  if (!tenant) return;
  req.tenantId = tenant.id;
  req.tenant = tenant;
}

/** Depuis un header X-Tenant-ID (appels internes / admin). */
export async function attachTenantFromHeader(req: TenantRequest): Promise<void> {
  const raw = req.headers['x-tenant-id'];
  if (!raw) return;
  const tenantId = Array.isArray(raw) ? Number(raw[0]) : Number(raw);
  if (!Number.isInteger(tenantId) || tenantId <= 0) return;
  await attachTenant(req, tenantId);
}
