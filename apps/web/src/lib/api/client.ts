import type { AccessTokenResponse, ApiError as ApiErrorBody } from '@mediagent/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

/** An error returned by the API in the shared `{ error: { code, message } }` shape. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// The access token lives only in memory (never localStorage), so XSS can't lift a long-lived token.
// The refresh token is an httpOnly cookie the browser sends to /auth/refresh.
let accessToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;
const expiryListeners = new Set<() => void>();

/**
 * Staff and patients have separate sessions (different refresh cookies and endpoints). The
 * provider of each area selects its realm; switching realms drops the other realm's token.
 */
export type SessionRealm = 'staff' | 'patient';
const REFRESH_PATH: Record<SessionRealm, string> = {
  staff: '/auth/refresh',
  patient: '/auth/patient/refresh',
};
let realm: SessionRealm = 'staff';

export const session = {
  selectRealm(next: SessionRealm) {
    if (next === realm) return;
    realm = next;
    accessToken = null;
  },
  setAccessToken(token: string | null) {
    accessToken = token;
  },
  hasAccessToken: () => accessToken !== null,
  /** Called when a refresh fails — the user must sign in again. */
  onExpired(listener: () => void) {
    expiryListeners.add(listener);
    return () => {
      expiryListeners.delete(listener);
    };
  },
};

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one request. */
export function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const res = await fetch(`${API_URL}${REFRESH_PATH[realm]}`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        accessToken = null;
        return false;
      }
      accessToken = ((await res.json()) as AccessTokenResponse).accessToken;
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Send the access token and retry once after a silent refresh. Default true. */
  auth?: boolean;
  /** Extra headers, e.g. `Idempotency-Key`. */
  headers?: Record<string, string>;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return request<T>(path, options, true);
}

async function request<T>(path: string, options: RequestOptions, canRetry: boolean): Promise<T> {
  const { method = 'GET', body, auth = true } = options;
  const headers: Record<string, string> = { ...options.headers };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      credentials: 'include',
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Network error');
  }

  if (res.status === 401 && auth && canRetry) {
    if (await refreshSession()) return request<T>(path, options, false);
    expiryListeners.forEach((listener) => listener());
  }

  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = (data as ApiErrorBody | null)?.error;
    throw new ApiError(
      res.status,
      error?.code ?? 'UNKNOWN',
      error?.message ?? res.statusText,
      error?.details,
    );
  }
  return data as T;
}

/**
 * Opens a server-sent-events response (a POST reply stream, or a GET live stream) and calls
 * `onEvent` with each event's JSON until the server ends it or `signal` aborts it (an abort
 * resolves quietly). Errors before the stream starts are thrown as `ApiError`, like `api()`.
 */
export async function apiStream(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
  onEvent: (event: unknown) => void,
): Promise<void> {
  const method = options.method ?? 'POST';
  const send = () => {
    const headers: Record<string, string> = { ...options.headers, Accept: 'text/event-stream' };
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return fetch(`${API_URL}${path}`, {
      method,
      headers,
      credentials: 'include',
      signal: options.signal,
      ...(method === 'POST' && { body: JSON.stringify(options.body ?? {}) }),
    });
  };

  let res: Response;
  try {
    res = await send();
    if (res.status === 401 && accessToken && (await refreshSession())) res = await send();
  } catch {
    if (options.signal?.aborted) return;
    throw new ApiError(0, 'NETWORK', 'Network error');
  }
  if (!res.ok || !res.body) {
    const error = ((await res.json().catch(() => null)) as ApiErrorBody | null)?.error;
    throw new ApiError(
      res.status,
      error?.code ?? 'UNKNOWN',
      error?.message ?? res.statusText,
      error?.details,
    );
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let end: number;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice('data: '.length))
          .join('\n');
        if (data) onEvent(JSON.parse(data));
      }
    }
  } catch {
    if (options.signal?.aborted) return;
    throw new ApiError(0, 'NETWORK', 'Network error');
  }
}
