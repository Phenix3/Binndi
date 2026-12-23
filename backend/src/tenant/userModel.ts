import { db } from '../db.js';
import type { TenantRole } from '../types.js';
import { tenantUsers } from '../schema.js';
import { eq, and } from 'drizzle-orm';

export interface TenantUser {
  tenant_id: number;
  user_id: number;
  role: TenantRole;
}

export async function addTenantUser(tenantId: number, userId: number, role: TenantRole = 'admin'): Promise<TenantUser> {
  await db.insert(tenantUsers).values({ tenant_id: tenantId, user_id: userId, role }).onConflictDoUpdate({
    target: [tenantUsers.tenant_id, tenantUsers.user_id],
    set: { role },
  });
  return { tenant_id: tenantId, user_id: userId, role };
}

export async function removeTenantUser(tenantId: number, userId: number): Promise<void> {
  await db.delete(tenantUsers).where(and(eq(tenantUsers.tenant_id, tenantId), eq(tenantUsers.user_id, userId)));
}

export async function getTenantRole(tenantId: number, userId: number): Promise<TenantRole | null> {
  const row = await db.select({ role: tenantUsers.role }).from(tenantUsers).where(and(eq(tenantUsers.tenant_id, tenantId), eq(tenantUsers.user_id, userId))).limit(1);
  return (row[0]?.role as TenantRole) ?? null;
}

export async function getTenantsForUser(userId: number): Promise<Array<{ tenant_id: number; role: TenantRole }>> {
  return (await db.select({ tenant_id: tenantUsers.tenant_id, role: tenantUsers.role }).from(tenantUsers).where(eq(tenantUsers.user_id, userId)).orderBy(tenantUsers.tenant_id)) as Array<{ tenant_id: number; role: TenantRole }>;
}
