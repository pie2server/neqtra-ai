import { useAuthStore } from '../store/auth';

export const API_BASE = import.meta.env.VITE_API_URL ?? '/api/v1';

/** First server-side message for one field of a 400 validation error, if any. */
export function apiFieldError(err: unknown, field: string): string | undefined {
  if (!(err instanceof ApiClientError)) return undefined;
  const details = err.details as Record<string, string[] | undefined> | undefined;
  return details?.[field]?.[0];
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let refreshInFlight: Promise<string | null> | null = null;

/**
 * Exchanges the stored refresh token for a new access token. Concurrent callers share one
 * request (refresh tokens rotate, so parallel refreshes would race). A rejected refresh
 * (revoked/expired) clears the session; a network failure keeps it and returns null.
 */
export function refreshAccessToken(): Promise<string | null> {
  refreshInFlight ??= (async () => {
    const { refreshToken, setTokens, clearSession } = useAuthStore.getState();
    if (!refreshToken) return null;
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      return null;
    }
    if (!res.ok) {
      clearSession();
      return null;
    }
    const json = (await res.json()) as { data: { accessToken: string; refreshToken: string } };
    setTokens(json.data.accessToken, json.data.refreshToken);
    return json.data.accessToken;
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** Sends the request as the signed-in person. Renews an expired sign-in once. */
async function authorizedFetch(path: string, options: RequestInit, retry = true): Promise<Response> {
  const { accessToken, refreshToken, activeOrgId, activeWorkspaceId } = useAuthStore.getState();

  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  if (activeOrgId) {
    headers.set('X-Organization-Id', activeOrgId);
  }
  if (activeWorkspaceId) {
    headers.set('X-Workspace-Id', activeWorkspaceId);
  }

  const res = await fetch(`${API_BASE}${path}`, { credentials: 'include', ...options, headers }).catch(() => {
    throw new ApiClientError(
      0,
      'OFFLINE',
      'Neqtra can’t be reached. Check your connection and try again.'
    );
  });

  if (res.status === 401 && retry && refreshToken && !path.startsWith('/auth/')) {
    // Another caller may already have refreshed while this request was in flight.
    if (useAuthStore.getState().accessToken !== accessToken || (await refreshAccessToken())) {
      return authorizedFetch(path, options, false);
    }
  }
  return res;
}

async function rawFetch<T>(path: string, options: RequestInit = {}, envelope = false): Promise<T> {
  const res = await authorizedFetch(path, options);

  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) throw errorOf(res, json);
  return (envelope ? json : json.data) as T;
}

function errorOf(
  res: Response,
  json: { error?: { code?: string; message?: string; details?: unknown } } | null
): ApiClientError {
  // A new server: whatever was opened, only the setup page works
  if (json?.error?.code === 'SETUP_REQUIRED' && window.location.pathname !== '/setup') window.location.replace('/setup');
  return new ApiClientError(
    res.status,
    json?.error?.code ?? 'REQUEST_FAILED',
    json?.error?.message ??
      (res.status >= 500 ? 'Neqtra is not responding. Try again in a moment.' : 'Request failed'),
    json?.error?.details
  );
}

/** Saves a file that only signed-in people may fetch. A plain link can't, it sends no sign-in. */
async function download(path: string, fileName: string): Promise<void> {
  const res = await authorizedFetch(path, { method: 'GET' });
  if (!res.ok) throw errorOf(res, await res.json().catch(() => null));
  const blob = await res.blob().catch(() => {
    throw new ApiClientError(0, 'DOWNLOAD_BROKEN', 'The download stopped halfway. Try again.');
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const api = {
  get: <T>(path: string) => rawFetch<T>(path, { method: 'GET' }),
  /** For paginated endpoints: returns the rows and the `meta` that `get` drops. */
  getPage: <T>(path: string) => rawFetch<{ data: T[]; meta: PageMeta }>(path, { method: 'GET' }, true),
  /** Like getPage, for endpoints that return more than one list. */
  getWithMeta: <T>(path: string) => rawFetch<{ data: T; meta: PageMeta }>(path, { method: 'GET' }, true),
  download,
  post: <T>(path: string, body?: unknown) =>
    rawFetch<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    rawFetch<T>(path, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    rawFetch<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => rawFetch<T>(path, { method: 'DELETE' }),
};
