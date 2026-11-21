'use client';

import NextError from 'next/error';

/**
 * Fallback for requests that never reach a locale segment (the proxy normally
 * redirects these). Rendered outside `[locale]`, so it cannot use translations.
 */
export default function GlobalNotFound() {
  return (
    <html lang="en">
      <body>
        <NextError statusCode={404} />
      </body>
    </html>
  );
}
