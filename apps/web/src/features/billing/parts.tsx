'use client';

import { useLocale, useTranslations } from 'next-intl';

import { BILLING_CURRENCY, formatMoney, type SubscriptionState } from '@mediagent/shared';

import { Badge } from '@/components/ui/Badge';

const STATE_TONES = {
  EXEMPT: 'neutral',
  TRIAL: 'info',
  ACTIVE: 'success',
  GRACE: 'warning',
  PAUSED: 'danger',
} as const;

export function StateBadge({ state }: { state: SubscriptionState }) {
  const t = useTranslations('billing.states');
  return <Badge tone={STATE_TONES[state]}>{t(state)}</Badge>;
}

/** Dates and amounts in the page's language (Kinyarwanda falls back to English formats). */
export function useBillingFormat() {
  const locale = useLocale();
  const intl = locale === 'rw' ? 'en-GB' : locale;
  return {
    date: (iso: string) =>
      new Intl.DateTimeFormat(intl, { dateStyle: 'medium' }).format(new Date(iso)),
    /** An amount in the currency's smallest unit (cents for USD): 1099 → "$10.99". */
    money: (amount: number, currency: string = BILLING_CURRENCY) =>
      formatMoney(amount, currency, locale === 'rw' ? 'en' : locale),
    number: (n: number) => new Intl.NumberFormat(intl).format(n),
  };
}

/**
 * Use against a plan limit: one accent bar on a light track (no limit = text only). Turns to the
 * warning colour from 90 %, so nearly-full is visible without reading the numbers.
 */
export function UsageMeter({
  label,
  value,
  max,
}: {
  label: string;
  value: number;
  max: number | null;
}) {
  const t = useTranslations('billing.usage');
  const f = useBillingFormat();
  const ratio = max ? Math.min(1, value / max) : 0;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-ink-muted tabular-nums">
          {max === null
            ? t('noLimit', { value: f.number(value) })
            : t('ofMax', { value: f.number(value), max: f.number(max) })}
        </span>
      </div>
      {max !== null && (
        <div
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={value}
          className="h-2 overflow-hidden rounded-full bg-brand-50"
        >
          <div
            className={
              ratio >= 0.9 ? 'h-full rounded-full bg-warning' : 'h-full rounded-full bg-brand-700'
            }
            style={{ width: `${Math.max(ratio * 100, value > 0 ? 2 : 0)}%` }}
          />
        </div>
      )}
    </div>
  );
}
