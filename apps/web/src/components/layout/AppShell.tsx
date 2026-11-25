'use client';

import { LogOut, Menu, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';

import { LocaleSwitcher } from '@/components/common/LocaleSwitcher';
import { EmptyState } from '@/components/common/States';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Input';
import { useAuth } from '@/features/auth/AuthProvider';
import { useCurrentHospital } from '@/features/auth/useCurrentHospital';
import { SubscriptionBanner } from '@/features/billing/SubscriptionBanner';
import { NAV_BY_ROLE, PLATFORM_NAV } from '@/features/dashboard/nav';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/cn';

/** Staff dashboard chrome: role-based sidebar, hospital switcher, language, sign out. */
export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations('dashboard');
  const tc = useTranslations('common');
  const { state, logout } = useAuth();
  const { current, memberships, select } = useCurrentHospital();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  const profile = state.status === 'authenticated' ? state.profile : null;
  const onPlatform = pathname === '/platform' || pathname.startsWith('/platform/');
  const nav = [
    ...(profile?.isSuperAdmin ? PLATFORM_NAV : []),
    ...(current ? NAV_BY_ROLE[current.role] : []),
  ];
  // The most specific matching item is active (e.g. /reception/book over /reception).
  const activeHref = nav
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .reduce<string | null>(
      (best, item) => (best && best.length >= item.href.length ? best : item.href),
      null,
    );

  const sidebar = (
    <nav aria-label={t('nav.label')} className="flex flex-col gap-1 p-3">
      {nav.map((item) => {
        const active = item.href === activeHref;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMenuOpen(false)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium',
              active
                ? 'bg-brand-50 text-brand-700'
                : 'text-ink-muted hover:bg-canvas hover:text-ink',
            )}
          >
            <item.icon aria-hidden="true" className="size-5" />
            {t(`nav.${item.labelKey}`)}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-dvh">
      <aside className="hidden w-64 shrink-0 border-r border-line bg-surface lg:block">
        <div className="flex h-16 items-center px-6 font-display text-lg font-bold text-brand-700">
          {tc('appName')}
        </div>
        {sidebar}
      </aside>

      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-ink/40"
            aria-label={t('shell.closeMenu')}
            onClick={() => setMenuOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-72 bg-surface">
            <div className="flex h-16 items-center justify-between px-4">
              <span className="font-display text-lg font-bold text-brand-700">{tc('appName')}</span>
              <Button variant="ghost" size="sm" onClick={() => setMenuOpen(false)}>
                <X aria-hidden="true" className="size-5" />
                <span className="sr-only">{t('shell.closeMenu')}</span>
              </Button>
            </div>
            {sidebar}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center gap-3 border-b border-line bg-surface px-4 lg:px-8">
          <Button variant="ghost" size="sm" className="lg:hidden" onClick={() => setMenuOpen(true)}>
            <Menu aria-hidden="true" className="size-5" />
            <span className="sr-only">{t('shell.openMenu')}</span>
          </Button>

          {memberships.length > 1 && current ? (
            <label className="flex items-center gap-2 text-sm">
              <span className="sr-only">{t('shell.hospital')}</span>
              <Select
                value={current.hospitalId}
                onChange={(e) => select(e.target.value)}
                className="min-h-9 w-auto max-w-56"
              >
                {memberships.map((m) => (
                  <option key={m.hospitalId} value={m.hospitalId}>
                    {m.hospitalName}
                  </option>
                ))}
              </Select>
            </label>
          ) : (
            <span className="truncate text-sm font-semibold">{current?.hospitalName}</span>
          )}

          <div className="ml-auto flex items-center gap-2">
            <LocaleSwitcher />
            <span className="hidden max-w-40 truncate text-sm text-ink-muted sm:inline">
              {profile?.fullName}
            </span>
            <Button variant="ghost" size="sm" onClick={() => void logout()}>
              <LogOut aria-hidden="true" className="size-4" />
              <span className="hidden sm:inline">{tc('actions.signOut')}</span>
            </Button>
          </div>
        </header>

        <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-8">
          {onPlatform ? (
            children
          ) : current ? (
            <>
              <SubscriptionBanner />
              {children}
            </>
          ) : (
            <EmptyState>
              <span className="block font-semibold text-ink">{t('shell.noHospital')}</span>
              {t('shell.noHospitalHelp')}
            </EmptyState>
          )}
        </main>
      </div>
    </div>
  );
}
