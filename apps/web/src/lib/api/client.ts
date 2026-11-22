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

export const session = {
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
      const res = await fetch(`${API_URL}/auth/refresh`, {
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
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return request<T>(path, options, true);
}

async function request<T>(path: string, options: RequestOptions, canRetry: boolean): Promise<T> {
  const { method = 'GET', body, auth = true } = options;
  const headers: Record<string, string> = {};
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
