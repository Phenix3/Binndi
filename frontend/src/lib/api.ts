/**
 * API client — auth par cookie HttpOnly avec refresh token (H6 sécurité).
 *
 * Les cookies `binndi_access` (15 min) et `binndi_refresh` (30 j) sont envoyés
 * automatiquement par le navigateur grâce à `credentials: 'include'`.
 * Aucun token n'est stocké en JavaScript — élimine le risque de vol XSS.
 *
 * Sur 401, le client tente un refresh (rotation) puis relance la requête originale.
 */

export class ApiError extends Error {
  status: number;
  /** Corps JSON de la réponse d'erreur. */
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** Éviter les refresh concurrents : un seul refresh à la fois. */
let refreshPromise: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
      return res.ok;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function request<T>(path: string, options: RequestInit = {}, _retried = false): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  const res = await fetch(path, { ...options, headers, credentials: 'include' });

  // H6 : sur 401 (hors login/refresh), tenter un refresh puis relancer.
  if (res.status === 401 && !_retried && !path.includes('/auth/login') && !path.includes('/auth/refresh')) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      return request<T>(path, options, true);
    }
    window.dispatchEvent(new CustomEvent('binndi:unauthorized'));
  }

  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (data as { error?: string }).error || `Erreur ${res.status}`;
    throw new ApiError(message, res.status, data as Record<string, unknown>);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};

export function downloadFile(path: string, fallbackName: string) {
  fetch(path, { credentials: 'include' })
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
