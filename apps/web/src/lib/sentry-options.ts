import type * as Sentry from '@sentry/nextjs';

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const PHONE = /\+?\d[\d\s-]{7,}\d/g;
const scrub = (text: string) => text.replace(EMAIL, '[email]').replace(PHONE, '[phone]');

/**
 * Sentry options for the web app (server and browser), used only when a DSN is set. Patient
 * data never goes out: every data-collection category is off, no replay or tracing, and
 * messages are scrubbed of emails and phone numbers.
 */
export function sentryOptions(dsn: string): Parameters<typeof Sentry.init>[0] {
  return {
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    tracesSampleRate: 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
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
  };
}
