import { useTranslations } from 'next-intl';

import { Link } from '@/i18n/navigation';

export default function NotFoundPage() {
  const t = useTranslations('notFound');

  return (
    <section className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="font-display text-2xl font-bold sm:text-3xl">{t('title')}</h1>
      <p className="mt-4 text-ink-muted">{t('description')}</p>
      <Link
        href="/"
        className="mt-8 inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 font-medium text-white hover:bg-brand-800"
      >
        {t('backHome')}
      </Link>
    </section>
  );
}
