'use client';

import { useTranslations } from 'next-intl';

import { ENDING_SOON_DAYS } from '@mediagent/shared';

import { useNow } from '@/components/common/useNow';
import { useCurrentHospital } from '@/features/auth/useCurrentHospital';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/cn';

import { useBilling } from './api';
import { useBillingFormat } from './parts';

const DAY_MS = 86_400_000;

/**
 * Shown to every staff member at the top of the dashboard when the subscription ends soon, has
 * ended (grace), or the assistant is paused. Admins get a link to pay.
 */
export function SubscriptionBanner() {
  const t = useTranslations('billing.banner');
  const f = useBillingFormat();
  const { isAdmin } = useCurrentHospital();
  const billing = useBilling();
  const now = useNow();
  const s = billing.data?.subscription;
  if (!s || s.state === 'EXEMPT') return null;
  let message: string | null = null;
  let urgent = false;
  // A card subscription renews by itself: no "ends soon" unless it is being cancelled.
  const renews = s.card?.status === 'active' && !s.card.cancelAtPeriodEnd;
  const cardFailing = s.card?.status === 'on_hold' || s.card?.status === 'past_due';
  if (s.state === 'PAUSED') {
    message = t('paused');
    urgent = true;
  } else if (cardFailing) {
    message = t('cardFailed');
    urgent = true;
  } else if (s.state === 'GRACE' && s.pausesAt) {
    message = t('grace', { date: f.date(s.pausesAt) });
    urgent = true;
  } else if (
    !renews &&
    s.periodEnd &&
    new Date(s.periodEnd).getTime() - now <= ENDING_SOON_DAYS * DAY_MS
  ) {
    message = t(s.state === 'TRIAL' ? 'trialEnding' : 'ending', { date: f.date(s.periodEnd) });
  }
  if (!message) return null;
  return (
    <div
      role={urgent ? 'alert' : 'status'}
      className={cn(
        'mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm',
        urgent
          ? 'border-danger/40 bg-danger/5 text-ink'
          : 'border-warning/40 bg-warning/5 text-ink',
      )}
    >
      <span>{message}</span>
      {isAdmin ? (
        <Link
          href="/dashboard/admin/billing"
          className="font-semibold text-brand-700 hover:underline"
        >
          {t('pay')}
        </Link>
      ) : (
        <span className="text-ink-muted">{t('askAdmin')}</span>
      )}
    </div>
  );
}
