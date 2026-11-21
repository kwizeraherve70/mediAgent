import type { Response } from 'express';

/** Refresh-token cookies. httpOnly so page scripts (and XSS) can't read them. */
export const REFRESH_COOKIES = {
  staff: { name: 'ma_rt', path: '/api/v1/auth' },
  patient: { name: 'ma_prt', path: '/api/v1/auth/patient' },
} as const;

export type RefreshCookie = (typeof REFRESH_COOKIES)[keyof typeof REFRESH_COOKIES];

export function createCookieWriter(options: { secure: boolean }) {
  const base = { httpOnly: true, secure: options.secure, sameSite: 'lax' as const };
  return {
    set(res: Response, cookie: RefreshCookie, token: string, expires: Date) {
      res.cookie(cookie.name, token, { ...base, path: cookie.path, expires });
    },
    clear(res: Response, cookie: RefreshCookie) {
      res.clearCookie(cookie.name, { ...base, path: cookie.path });
    },
  };
}

export type CookieWriter = ReturnType<typeof createCookieWriter>;
