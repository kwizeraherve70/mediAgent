import { Check } from 'lucide-react';
import Image from 'next/image';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { PLAN_TIERS, PLANS, TRIAL_PLAN, formatMoney } from '@mediagent/shared';

import { buttonClasses } from '@/components/ui/Button';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/cn';

// CC0 (public domain): "Midwife, Franca, hospital Ghana", https://www.rawpixel.com/image/8759393
import clinicStaff from './assets/clinic-staff.webp';
import { ScheduleDemo } from './ScheduleDemo';

const container = 'mx-auto w-full max-w-7xl px-4 lg:px-8';
const sectionTitle = 'font-display text-2xl font-bold tracking-tight text-balance sm:text-3xl';

function CallToAction() {
  const t = useTranslations('home');
  return (
    <div className="flex flex-wrap gap-3">
      <Link href="/signup" className={buttonClasses('primary', 'lg')}>
        {t('signup')}
      </Link>
      <Link href="/login" className={buttonClasses('secondary', 'lg')}>
        {t('signIn')}
      </Link>
    </div>
  );
}

export function Hero() {
  const t = useTranslations('home');
  return (
    <section
      className={cn(
        container,
        'grid grid-cols-1 gap-12 pt-12 pb-16 sm:pt-20 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16 lg:pb-24',
      )}
    >
      <div className="flex flex-col justify-center">
        <h1 className="max-w-[16ch] font-display text-4xl leading-[1.08] font-bold tracking-tight text-balance sm:text-5xl lg:text-[3.5rem]">
          {t('title')}
        </h1>
        <p className="mt-6 max-w-[36rem] text-lg text-ink-muted">{t('description')}</p>
        <div className="mt-8">
          <CallToAction />
        </div>
        <p className="mt-4 max-w-[36rem] text-sm text-ink-muted">{t('trialNote')}</p>
        <p className="mt-10 max-w-[36rem] border-t border-line pt-5 text-sm text-ink">
          {t('patientNote')}
        </p>
      </div>
      <ScheduleDemo />
    </section>
  );
}

const STEPS = ['ask', 'offer', 'hold', 'confirm', 'remind'] as const;

/** A real sequence, drawn as a timeline: across from `lg`, down on smaller screens. */
export function HowItWorks() {
  const t = useTranslations('home.how');
  return (
    <section className="border-t border-line py-16 sm:py-24">
      <div className={container}>
        <h2 className={sectionTitle}>{t('title')}</h2>
        <ol className="relative mt-10 grid gap-8 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-line lg:grid-cols-5 lg:gap-6 lg:before:top-[5px] lg:before:right-0 lg:before:bottom-auto lg:before:left-0 lg:before:h-px lg:before:w-auto">
          {STEPS.map((step) => (
            <li key={step} className="relative pl-8 lg:pt-8 lg:pl-0">
              <span
                aria-hidden="true"
                className="absolute top-1.5 left-0 size-[11px] rounded-full bg-brand-700 ring-4 ring-canvas lg:top-0"
              />
              <h3 className="font-semibold text-ink">{t(`steps.${step}.title`)}</h3>
              <p className="mt-2 text-sm text-ink-muted">{t(`steps.${step}.body`)}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const CHANNELS = [
  { key: 'web', languages: ['rw', 'en', 'fr'] },
  { key: 'whatsapp', languages: ['rw', 'en', 'fr'] },
  { key: 'phone', languages: ['en', 'fr'] },
] as const;
const LANGUAGES = ['rw', 'en', 'fr'] as const;

export function Channels() {
  const t = useTranslations('home.channels');
  const tc = useTranslations('common.localeSwitcher');
  return (
    <section className="border-t border-line py-16 sm:py-24">
      <div
        className={cn(
          container,
          'grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]',
        )}
      >
        <div>
          <h2 className={sectionTitle}>{t('title')}</h2>
          <p className="mt-4 max-w-[32rem] text-base text-ink-muted">{t('description')}</p>
        </div>
        <div>
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium text-ink-muted sm:px-5">
                    {t('channel')}
                  </th>
                  {LANGUAGES.map((l) => (
                    <th
                      key={l}
                      scope="col"
                      className="px-2 py-3 text-center font-medium text-ink-muted sm:px-3"
                    >
                      <span aria-hidden="true" className="sm:hidden">
                        {l.toUpperCase()}
                      </span>
                      <span className="sr-only sm:not-sr-only">{tc(l)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {CHANNELS.map((c) => (
                  <tr key={c.key} className="border-t border-line">
                    <th scope="row" className="px-4 py-4 font-medium text-ink sm:px-5">
                      {t(c.key)}
                    </th>
                    {LANGUAGES.map((l) => (
                      <td key={l} className="px-2 py-4 text-center sm:px-3">
                        {(c.languages as readonly string[]).includes(l) ? (
                          <>
                            <Check aria-hidden="true" className="mx-auto size-5 text-brand-700" />
                            <span className="sr-only">{t('yes')}</span>
                          </>
                        ) : (
                          <span className="text-ink-muted">{t('notYet')}</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 max-w-[40rem] text-sm text-ink-muted">{t('note')}</p>
        </div>
      </div>
    </section>
  );
}

const ROLES = ['reception', 'doctors', 'admins'] as const;

/** Photo beside the roles from `lg`; below it, the photo sits between the title and the roles. */
export function Staff() {
  const t = useTranslations('home.staff');
  return (
    <section className="border-t border-line py-16 sm:py-24">
      <div
        className={cn(
          container,
          'grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center lg:gap-x-16 lg:gap-y-8',
        )}
      >
        <h2 className={cn(sectionTitle, 'lg:col-start-2 lg:row-start-1 lg:self-end')}>
          {t('title')}
        </h2>
        <Image
          src={clinicStaff}
          alt={t('photoAlt')}
          placeholder="blur"
          sizes="(min-width: 1280px) 520px, (min-width: 1024px) 42vw, 100vw"
          className="aspect-[4/3] w-full rounded-xl border border-line object-cover object-[60%_center] lg:col-start-1 lg:row-span-2 lg:row-start-1"
        />
        <dl className="grid gap-8 sm:grid-cols-3 sm:gap-10 lg:col-start-2 lg:grid-cols-1 lg:gap-6 lg:self-start">
          {ROLES.map((role) => (
            <div key={role}>
              <dt className="font-semibold text-ink">{t(`${role}.title`)}</dt>
              <dd className="mt-2 max-w-[38ch] text-base text-ink-muted lg:max-w-[52ch]">
                {t(`${role}.body`)}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/** The product's hard limit, given its own band so it reads as a commitment, not a feature. */
export function Limits() {
  const t = useTranslations('home.limits');
  return (
    <section className="border-y border-line bg-surface py-16 sm:py-24">
      <div
        className={cn(
          container,
          'grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]',
        )}
      >
        <h2 className={cn(sectionTitle, 'max-w-[20ch]')}>{t('title')}</h2>
        <ul className="flex max-w-[40rem] flex-col divide-y divide-line">
          {(['advice', 'emergency', 'privacy'] as const).map((k) => (
            <li key={k} className="py-4 text-base text-ink first:pt-0 last:pb-0">
              {t(k)}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Plans() {
  const t = useTranslations('home.plans');
  const tb = useTranslations('billing');
  const locale = useLocale();
  const money = (cents: number) => formatMoney(cents, 'USD', locale === 'rw' ? 'en' : locale);
  const number = (n: number) => new Intl.NumberFormat(locale === 'rw' ? 'en' : locale).format(n);
  const yes = (
    <>
      <Check aria-hidden="true" className="size-5 text-brand-700" />
      <span className="sr-only">{t('included')}</span>
    </>
  );
  const no = (
    <span className="text-ink-muted">
      <span aria-hidden="true">–</span>
      <span className="sr-only">{t('notIncluded')}</span>
    </span>
  );
  const row = (label: string, cell: (plan: (typeof PLAN_TIERS)[number]) => ReactNode) => (
    <tr className="border-t border-line">
      <th scope="row" className="px-4 py-4 font-medium text-ink-muted sm:px-5">
        {label}
      </th>
      {PLAN_TIERS.map((p) => (
        <td
          key={p}
          className={cn('px-4 py-4 text-ink tabular-nums', p === TRIAL_PLAN && 'bg-brand-50/60')}
        >
          {cell(p)}
        </td>
      ))}
    </tr>
  );

  return (
    <section id="plans" className="py-16 sm:py-24">
      <div className={container}>
        <div className="max-w-[40rem]">
          <h2 className={sectionTitle}>{t('title')}</h2>
          <p className="mt-4 text-base text-ink-muted">{t('description')}</p>
        </div>
        {/* Phones: one block per plan. From md: a comparison table. */}
        <ul className="mt-10 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface md:hidden">
          {PLAN_TIERS.map((p) => {
            const def = PLANS[p];
            return (
              <li key={p} className={cn('px-4 py-5', p === TRIAL_PLAN && 'bg-brand-50/60')}>
                {p === TRIAL_PLAN && (
                  <span className="mb-1 block text-xs font-medium text-brand-700">
                    {t('trial')}
                  </span>
                )}
                <div className="flex items-baseline justify-between gap-4">
                  <span className="font-display text-lg font-bold">{tb(`plans.${p}.name`)}</span>
                  <span className="font-display text-xl font-bold tabular-nums">
                    {money(def.monthlyPriceCents)}
                    <span className="font-sans text-sm font-normal text-ink-muted">
                      {' '}
                      {tb('pay.perMonth')}
                    </span>
                  </span>
                </div>
                <ul className="mt-3 flex flex-col gap-1.5 text-sm text-ink">
                  <li>
                    {def.maxDoctors === null
                      ? tb('plans.unlimitedDoctors')
                      : tb('plans.doctors', { count: def.maxDoctors })}
                  </li>
                  <li>{tb('plans.conversations', { count: def.monthlyConversations })}</li>
                  {(['WEB', 'WHATSAPP', 'VOICE'] as const).map((c) =>
                    def.channels.includes(c) ? (
                      <li key={c} className="flex items-center gap-1.5">
                        <Check aria-hidden="true" className="size-4 text-brand-700" />
                        {tb(`plans.channel.${c}`)}
                      </li>
                    ) : (
                      <li key={c} className="text-ink-muted line-through">
                        {tb(`plans.channel.${c}`)}
                        <span className="sr-only"> {tb('plans.notIncluded')}</span>
                      </li>
                    ),
                  )}
                </ul>
              </li>
            );
          })}
        </ul>
        <div className="mt-10 hidden overflow-x-auto rounded-xl border border-line bg-surface md:block">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th scope="col" className="w-[34%] px-4 py-4 font-medium text-ink-muted sm:px-5">
                  <span className="sr-only">{t('plan')}</span>
                </th>
                {PLAN_TIERS.map((p) => (
                  <th
                    key={p}
                    scope="col"
                    className={cn(
                      'px-4 pt-5 pb-4 align-bottom',
                      p === TRIAL_PLAN && 'bg-brand-50/60',
                    )}
                  >
                    {p === TRIAL_PLAN && (
                      <span className="mb-1 block text-xs font-medium text-brand-700">
                        {t('trial')}
                      </span>
                    )}
                    <span className="block font-display text-lg font-bold text-ink">
                      {tb(`plans.${p}.name`)}
                    </span>
                    <span className="mt-1 block font-display text-2xl font-bold text-ink tabular-nums">
                      {money(PLANS[p].monthlyPriceCents)}
                      <span className="font-sans text-sm font-normal text-ink-muted">
                        {' '}
                        {tb('pay.perMonth')}
                      </span>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {row(t('doctors'), (p) => {
                const max = PLANS[p].maxDoctors;
                return max === null ? t('unlimited') : number(max);
              })}
              {row(t('conversations'), (p) => number(PLANS[p].monthlyConversations))}
              {row(tb('plans.channel.WEB'), (p) => (PLANS[p].channels.includes('WEB') ? yes : no))}
              {row(tb('plans.channel.WHATSAPP'), (p) =>
                PLANS[p].channels.includes('WHATSAPP') ? yes : no,
              )}
              {row(tb('plans.channel.VOICE'), (p) =>
                PLANS[p].channels.includes('VOICE') ? yes : no,
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-sm text-ink-muted">
          {t('everyPlan')} {tb('pay.pricesCurrency')}
        </p>
      </div>
    </section>
  );
}

export function ClosingCall() {
  const t = useTranslations('home.cta');
  return (
    <section className="border-t border-line bg-brand-50 py-16 sm:py-20">
      <div
        className={cn(container, 'flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between')}
      >
        <div className="max-w-[36rem]">
          <h2 className={sectionTitle}>{t('title')}</h2>
          <p className="mt-4 text-base text-ink-muted">{t('body')}</p>
        </div>
        <CallToAction />
      </div>
    </section>
  );
}

export function HomeFooter() {
  const t = useTranslations('home.footer');
  const tc = useTranslations('common');
  return (
    <footer className="border-t border-line bg-surface">
      <div
        className={cn(container, 'flex flex-wrap items-center justify-between gap-4 py-8 text-sm')}
      >
        <span className="font-display font-bold text-brand-700">{tc('appName')}</span>
        <Link
          href="/privacy"
          className="text-ink-muted underline-offset-4 hover:text-ink hover:underline"
        >
          {t('privacy')}
        </Link>
      </div>
    </footer>
  );
}
