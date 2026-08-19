import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setToken } from './api';
import type { PublicConfig, Settings, User } from './types';

interface AuthState {
  user: User | null;
  settings: Settings | null;
  publicConfig: PublicConfig | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (email: string, name: string, password: string) => Promise<User>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  setUser: (u: User) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [publicConfig, setPublicConfig] = useState<PublicConfig | null>(null);
  const [loading, setLoading] = useState(true);

  const loadPublicConfig = useCallback(async () => {
    try {
      const cfg = await api.get<PublicConfig>('/api/auth/config');
      setPublicConfig(cfg);
    } catch {
      /* ignore */
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const data = await api.get<{ user: User; settings: Settings }>('/api/auth/me');
      setUser(data.user);
      setSettings(data.settings);
    } catch {
      setUser(null);
      setSettings(null);
    }
  }, []);

  useEffect(() => {
    loadPublicConfig();
    // Phase 2 cookie HttpOnly : on tente toujours /api/auth/me au montage.
    // Le cookie HttpOnly est envoyé automatiquement par le navigateur (credentials: 'include').
    // Si un token localStorage existe encore (backward-compat 30j), il est envoyé en header.
    // Si aucun des deux n'est présent, /api/auth/me renvoie 401 → user reste null.
    refreshUser().finally(() => setLoading(false));
  }, [loadPublicConfig, refreshUser]);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setSettings(null);
    };
    window.addEventListener('afrodocs:unauthorized', onUnauthorized);
    return () => window.removeEventListener('afrodocs:unauthorized', onUnauthorized);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const data = await api.post<{ token: string; user: User }>('/api/auth/login', { email, password });
    // backward-compat 30j : on continue de stocker le token en localStorage
    // pour les anciennes sessions. Le backend set aussi le cookie HttpOnly.
    setToken(data.token);
    setUser(data.user);
    loadPublicConfig();
    return data.user;
  }, [loadPublicConfig]);

  const register = useCallback(async (email: string, name: string, password: string) => {
    const data = await api.post<{ token: string; user: User }>('/api/auth/register', { email, name, password });
    setToken(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setSettings(null);
    // Le cookie HttpOnly est géré côté serveur. On fait un appel pour le clear.
    fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {
      /* ignore — le cookie sera purgé à l'expiration */
    });
  }, []);

  const value: AuthState = {
    user,
    settings,
    publicConfig,
    loading,
    login,
    register,
    logout,
    refreshUser,
    setUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth doit être utilisé dans <AuthProvider>');
  return ctx;
}
