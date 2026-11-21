import type { ReactNode } from 'react';

/**
 * Pass-through root layout. `<html>` and `<body>` are rendered by `[locale]/layout.tsx`
 * so the `lang` attribute always matches the active locale.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
