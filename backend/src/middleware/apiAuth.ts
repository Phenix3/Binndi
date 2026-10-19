import type { Request, Response, NextFunction } from 'express';
import { verifyApiKey } from '../tenant/apiKey.js';
import { getTenantById } from '../tenant/model.js';
import { isActiveTenant } from '../tenant/model.js';
import type { ApiKey } from '../types.js';

export interface ApiAuthRequest extends Request {
  tenantId?: number;
  apiKey?: ApiKey;
}

const KEY_PREFIX = 'ak_live_';

/**
 * Middleware d'authentification API B2B par clé.
 * Lit Authorization: Bearer ak_..., vérifie la clé, injecte req.tenantId.
 * Réponses : 401 si clé absente/invalide, 403 si tenant suspendu.
 */
export async function requireApiKey(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Clé API requise (Authorization: Bearer ak_...)' });
  }

  const rawKey = header.slice(7).trim();
  if (!rawKey.startsWith(KEY_PREFIX)) {
    return res.status(401).json({ error: 'Clé API invalide' });
  }

  const apiKey = await verifyApiKey(rawKey);
  if (!apiKey) {
    return res.status(401).json({ error: 'Clé API invalide ou révoquée' });
  }

  const tenant = await getTenantById(apiKey.tenant_id);
  if (!tenant) {
    return res.status(403).json({ error: 'Tenant introuvable' });
  }
  if (!isActiveTenant(tenant)) {
    return res.status(403).json({ error: 'Tenant suspendu' });
  }

  const apiReq = req as ApiAuthRequest;
  apiReq.tenantId = tenant.id;
  apiReq.apiKey = apiKey;
  next();
}
