'use client';

import { useLocale, useTranslations } from 'next-intl';

import { Link, usePathname } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { cn } from '@/lib/cn';

export function LocaleSwitcher() {
  const t = useTranslations('common.localeSwitcher');
  const currentLocale = useLocale();
  const pathname = usePathname();

  return (
    <nav aria-label={t('label')}>
      <ul className="flex items-center gap-1 text-sm">
        {routing.locales.map((locale) => (
          <li key={locale}>
            <Link
              href={pathname}
              locale={locale}
              lang={locale}
              aria-current={locale === currentLocale ? 'true' : undefined}
              className={cn(
                'rounded-lg px-2 py-1 font-medium uppercase',
                locale === currentLocale
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <span aria-hidden="true">{locale}</span>
              <span className="sr-only">{t(locale)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
