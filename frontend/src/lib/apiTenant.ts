/**
 * API client tenant — authentification par clé API Bearer (ak_live_…).
 * Utilisé par le portail tenant pour toutes les routes /api/v1.
 *
 * La clé API est stockée en localStorage (clé 'afrodocs_tenant_api_key').
 * Aucun cookie n'est utilisé — l'authentification repose sur le header Authorization.
 */
export class TenantApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const API_KEY_STORAGE_KEY = 'afrodocs_tenant_api_key';
const TENANT_STORAGE_KEY = 'afrodocs_tenant';
const BASE_PATH = '/api/v1';

function getApiKey(): string | null {
  if (typeof localStorage === 'undefined') return null;
  return localStorage.getItem(API_KEY_STORAGE_KEY);
}

function getTenant(): { id: number; name: string; slug: string; role: string } | null {
  if (typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(TENANT_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function setSession(apiKey: string, tenant: { id: number; name: string; slug: string; role: string }): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(API_KEY_STORAGE_KEY, apiKey);
  localStorage.setItem(TENANT_STORAGE_KEY, JSON.stringify(tenant));
}

function clearSession(): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(API_KEY_STORAGE_KEY);
  localStorage.removeItem(TENANT_STORAGE_KEY);
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const apiKey = getApiKey();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const res = await fetch(`${BASE_PATH}${path}`, { ...options, headers });

  if (res.status === 401 || res.status === 403) {
    clearSession();
    const data = await res.json().catch(() => ({}));
    throw new TenantApiError((data as { error?: string }).error || `Accès refusé (${res.status})`, res.status);
  }

  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (data as { error?: string }).error || `Erreur ${res.status}`;
    throw new TenantApiError(message, res.status);
  }
  return data as T;
}

export const apiTenant = {
  /** Stocke la session après un login tenant réussi. */
  setSession,

  /** Retourne la clé API stockée. */
  getApiKey,

  /** Retourne les infos du tenant stockées. */
  getTenant,

  /** Efface la session (logout). */
  clearSession,

  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),

  downloadFile(path: string, fallbackName: string) {
    return downloadFileImpl(path, fallbackName);
  },
};

// Standalone download function (used both by apiTenant and as named export)
export function downloadFileImpl(path: string, fallbackName: string): void {
  const apiKey = getApiKey();
  if (!apiKey) throw new TenantApiError('Non authentifié', 401);
  fetch(`${BASE_PATH}${path}`, { headers: { Authorization: `Bearer ${apiKey}` } })
    .then((res) => {
      if (!res.ok) throw new Error('Échec du téléchargement');
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : fallbackName;
      return res.blob().then((blob) => ({ blob, filename }));
    })
    .then(({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });
}

// Named exports for convenience
export { getApiKey, getTenant, clearSession };
export { downloadFileImpl as downloadFile };

