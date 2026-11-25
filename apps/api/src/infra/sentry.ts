import * as Sentry from '@sentry/node';

import type { Env } from '@/config/env';

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const PHONE = /\+?\d[\d\s-]{7,}\d/g;

/** Masks emails and phone numbers in free text before it leaves the server. */
export function scrub(text: string): string {
  return text.replace(EMAIL, '[email]').replace(PHONE, '[phone]');
}

/**
 * Error reporting (Sentry), on only when SENTRY_DSN is set. Patient data never goes out: every
 * data-collection category is off (bodies, headers, cookies, query strings, user, AI inputs and
 * outputs, database and queue payloads, local variables), and `beforeSend` strips request data
 * and masks emails/phone numbers in messages and breadcrumbs as a second layer. No tracing.
 */
export function createSentry(env: Env) {
  if (!env.SENTRY_DSN) return null;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    tracesSampleRate: 0,
    // Sentry 11 collects all of these by default; patient data must never leave, so all off.
    // (Agent prompts and replies contain patients' chats; local variables may hold records.)
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    beforeBreadcrumb(breadcrumb) {
      if (breadcrumb.message) breadcrumb.message = scrub(breadcrumb.message);
      delete breadcrumb.data;
      return breadcrumb;
    },
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.headers;
        delete event.request.query_string;
        if (event.request.url) event.request.url = event.request.url.split('?')[0];
      }
      delete event.user;
      if (event.message) event.message = scrub(event.message);
      for (const ex of event.exception?.values ?? []) {
        if (ex.value) ex.value = scrub(ex.value);
      }
      return event;
    },
  });
  return {
    capture: (err: unknown) => {
      Sentry.captureException(err);
    },
    flush: () => Sentry.flush(2000),
  };
}
