import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { LocaleSwitcher } from '@/components/common/LocaleSwitcher';
import { Link } from '@/i18n/navigation';

/** Centered card used by every sign-in screen. `wide` leaves the layout to the page (sign-up). */
export function AuthLayout({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const t = useTranslations('common');
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-16 items-center justify-between px-4 lg:px-8">
        <Link href="/" className="font-display text-lg font-bold text-brand-700">
          {t('appName')}
        </Link>
        <LocaleSwitcher />
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 pt-8 pb-16 sm:pt-16">
        {wide ? (
          <div className="w-full max-w-5xl">{children}</div>
        ) : (
          <AuthCard>{children}</AuthCard>
        )}
      </main>
    </div>
  );
}

export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 sm:p-8">
      {children}
    </div>
  );
}

export function AuthHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-6">
      <h1 className="font-display text-2xl font-bold">{title}</h1>
      {subtitle && <p className="mt-2 text-sm text-ink-muted">{subtitle}</p>}
    </div>
  );
}
