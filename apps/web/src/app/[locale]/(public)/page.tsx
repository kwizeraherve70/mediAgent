import { type Locale, useTranslations } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { use } from 'react';

import { buttonClasses } from '@/components/ui/Button';
import { Link } from '@/i18n/navigation';

interface HomePageProps {
  params: Promise<{ locale: string }>;
}

/** Placeholder platform landing page: sign-up and staff sign-in. Hospital pages live at /h/[slug]. */
export default function HomePage({ params }: HomePageProps) {
  const { locale } = use(params);
  // [locale]/layout.tsx has already rejected unsupported locales with notFound().
  setRequestLocale(locale as Locale);
  const t = useTranslations('home');

  return (
    <section className="mx-auto max-w-xl px-4 py-16 text-center sm:py-24">
      <p className="inline-block rounded-full bg-brand-50 px-3 py-1 text-sm font-medium text-brand-700">
        {t('status')}
      </p>
      <h1 className="mt-6 font-display text-2xl font-bold sm:text-3xl">{t('title')}</h1>
      <p className="mt-4 text-base text-ink-muted">{t('description')}</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link href="/signup" className={buttonClasses()}>
          {t('signup')}
        </Link>
        <Link href="/login" className={buttonClasses('secondary')}>
          {t('signIn')}
        </Link>
      </div>
    </section>
  );
}
