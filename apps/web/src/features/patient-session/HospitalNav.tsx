'use client';

import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/Button';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/cn';

import { usePatientSession } from './PatientSessionProvider';

/** Hospital sub-header on patient pages: name, booking and "My appointments" links, sign out. */
export function HospitalNav() {
  const t = useTranslations('hospitalNav');
  const { hospital, state, logout } = usePatientSession();
  const pathname = usePathname();
  const base = `/h/${hospital.slug}`;
  const links = [
    { href: `${base}/chat`, label: t('chat') },
    { href: `${base}/book`, label: t('book') },
    { href: `${base}/appointments`, label: t('myAppointments') },
  ];

  return (
    <div className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
        <Link href={base} className="min-h-11 content-center font-semibold text-ink">
          {hospital.name}
        </Link>
        <nav aria-label={t('label')} className="flex items-center gap-1">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={pathname === link.href ? 'page' : undefined}
              className={cn(
                'min-h-11 content-center rounded-lg px-3 text-sm font-medium',
                pathname === link.href
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-ink-muted hover:bg-canvas hover:text-ink',
              )}
            >
              {link.label}
            </Link>
          ))}
          {state.status === 'authenticated' && (
            <Button variant="ghost" size="sm" onClick={() => void logout()}>
              {t('signOut')}
            </Button>
          )}
        </nav>
      </div>
    </div>
  );
}
