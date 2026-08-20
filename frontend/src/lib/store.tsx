import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api';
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
    // H6 : au montage, tenter un refresh (rotation) puis /api/auth/me pour restaurer la session.
    (async () => {
      try {
        const refreshRes = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
        if (refreshRes.ok) {
          await refreshUser();
        } else {
          setUser(null);
          setSettings(null);
        }
      } catch {
        setUser(null);
        setSettings(null);
      }
    })().finally(() => setLoading(false));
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
    // C1 sécurité : le backend ne retourne plus de token dans le body.
    // Le cookie HttpOnly est automatiquement setté par Set-Cookie.
    const data = await api.post<{ user: User }>('/api/auth/login', { email, password });
    setUser(data.user);
    loadPublicConfig();
    return data.user;
  }, [loadPublicConfig]);

  const register = useCallback(async (email: string, name: string, password: string) => {
    const data = await api.post<{ user: User }>('/api/auth/register', { email, name, password });
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(() => {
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
