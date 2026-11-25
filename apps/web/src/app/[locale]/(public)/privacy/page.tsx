import { getTranslations } from 'next-intl/server';

/** The privacy notice patients agree to. The text is a placeholder until legal confirms it. */
export default async function PrivacyPage() {
  const t = await getTranslations('privacy');
  const sections = ['who', 'data', 'why', 'keep', 'rights', 'contact'] as const;
  return (
    <article className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-3xl font-bold">{t('title')}</h1>
        <p className="text-sm text-ink-muted">{t('version')}</p>
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-ink">
          {t('draftNotice')}
        </p>
      </header>
      {sections.map((s) => (
        <section key={s} className="flex flex-col gap-1.5">
          <h2 className="font-display text-xl font-semibold">{t(`${s}.title`)}</h2>
          <p className="text-base whitespace-pre-line text-ink">{t(`${s}.body`)}</p>
        </section>
      ))}
    </article>
  );
}
