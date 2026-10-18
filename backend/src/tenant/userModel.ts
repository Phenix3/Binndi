import { db } from '../db.js';
import type { Role } from '../types.js';

export interface TenantUser {
  tenant_id: number;
  user_id: number;
  role: Role;
}

export function addTenantUser(tenantId: number, userId: number, role: Role = 'admin'): TenantUser {
  db.prepare(
    'INSERT INTO tenant_users (tenant_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT(tenant_id, user_id) DO UPDATE SET role = excluded.role'
  ).run(tenantId, userId, role);
  return { tenant_id: tenantId, user_id: userId, role };
}

export function removeTenantUser(tenantId: number, userId: number): void {
  db.prepare('DELETE FROM tenant_users WHERE tenant_id = ? AND user_id = ?').run(tenantId, userId);
}

export function getTenantRole(tenantId: number, userId: number): Role | null {
  const row = db.prepare('SELECT role FROM tenant_users WHERE tenant_id = ? AND user_id = ?').get(tenantId, userId) as
    | { role: Role }
    | undefined;
  return row?.role ?? null;
}

export function getTenantsForUser(userId: number): Array<{ tenant_id: number; role: Role }> {
  return db
    .prepare('SELECT tenant_id, role FROM tenant_users WHERE user_id = ? ORDER BY tenant_id')
    .all(userId) as Array<{ tenant_id: number; role: Role }>;
}
