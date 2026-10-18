/**
 * Contexte d'authentification tenant (portail B2B).
 * Séparé de l'auth admin/consumer (cookie) — le tenant utilise une clé API Bearer.
 */
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api';
import type { Tenant, TenantLoginResponse, User } from './types';

interface TenantAuthState {
  user: User | null;
  tenant: Tenant & { role: string } | null;
  apiKey: string | null;
  loading: boolean;
  login: (email: string, password: string, tenantSlug: string) => Promise<void>;
  logout: () => void;
}

const TenantAuthContext = createContext<TenantAuthState | null>(null);

export function TenantAuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [tenant, setTenant] = useState<Tenant & { role: string } | null>(null);
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Restaurer la session depuis localStorage au montage.
    const key = localStorage.getItem('afrodocs_tenant_api_key');
    const rawTenant = localStorage.getItem('afrodocs_tenant');
    if (key && rawTenant) {
      try {
        setApiKey(key);
        setTenant(JSON.parse(rawTenant));
        setUser(JSON.parse(localStorage.getItem('afrodocs_tenant_user') ?? 'null'));
      } catch {
        /* ignore — session invalide */
      }
    }
    setLoading(false);
  }, []);

  const login = useCallback(async (email: string, password: string, tenantSlug: string) => {
    const data = await api.post<TenantLoginResponse>('/api/auth/tenant-login', {
      email,
      password,
      tenantSlug,
    });
    setUser(data.user);
    setTenant(data.tenant);
    setApiKey(data.apiKey);
    localStorage.setItem('afrodocs_tenant_api_key', data.apiKey);
    localStorage.setItem('afrodocs_tenant', JSON.stringify(data.tenant));
    localStorage.setItem('afrodocs_tenant_user', JSON.stringify(data.user));
  }, []);

  const logout = useCallback(() => {
    setUser(null);
    setTenant(null);
    setApiKey(null);
    localStorage.removeItem('afrodocs_tenant_api_key');
    localStorage.removeItem('afrodocs_tenant');
    localStorage.removeItem('afrodocs_tenant_user');
  }, []);

  const value: TenantAuthState = { user, tenant, apiKey, loading, login, logout };
  return <TenantAuthContext.Provider value={value}>{children}</TenantAuthContext.Provider>;
}

export function useTenantAuth(): TenantAuthState {
  const ctx = useContext(TenantAuthContext);
  if (!ctx) throw new Error('useTenantAuth doit être utilisé dans <TenantAuthProvider>');
  return ctx;
}
