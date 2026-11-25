import * as Sentry from '@sentry/nextjs';

import { sentryOptions } from '@/lib/sentry-options';

/** Server-side error reporting; off unless NEXT_PUBLIC_SENTRY_DSN is set. */
export function register() {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (dsn) Sentry.init(sentryOptions(dsn));
}

export const onRequestError = Sentry.captureRequestError;
