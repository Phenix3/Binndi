/**
 * API client — auth par cookie HttpOnly (Phase 2 + C1 sécurité).
 *
 * Le cookie `afrodocs_token` est envoyé automatiquement par le navigateur
 * grâce à `credentials: 'include'`. Aucun token n'est stocké en JavaScript
 * (ni localStorage, ni variable) — élimine le risque de vol XSS.
 */

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  // Plus de Bearer header — auth 100% cookie HttpOnly.
  // Le cookie est envoyé automatiquement grâce à credentials: 'include'.

  const res = await fetch(path, { ...options, headers, credentials: 'include' });

  if (res.status === 401) {
    if (!path.includes('/auth/login')) {
      window.dispatchEvent(new CustomEvent('afrodocs:unauthorized'));
    }
  }

  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (data as { error?: string }).error || `Erreur ${res.status}`;
    throw new ApiError(message, res.status);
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
