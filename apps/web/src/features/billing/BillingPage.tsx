'use client';

import { Check, CreditCard, ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import {
  PLANS,
  PLAN_TIERS,
  type PaymentDto,
  type PlanTier,
  type SubscriptionDto,
} from '@mediagent/shared';

import { ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useNow } from '@/components/common/useNow';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Table, Td, Th } from '@/components/ui/Table';
import { cn } from '@/lib/cn';

import {
  useBilling,
  useBillingPortal,
  useChangePlan,
  useStartCheckout,
  useUpdateCardSubscription,
} from './api';
import { StateBadge, UsageMeter, useBillingFormat } from './parts';

/** After Dodo's checkout, how long the page waits for the webhook before saying so. */
const CONFIRM_TIMEOUT_MS = 90_000;

/**
 * After Dodo's checkout (`?checkout=done`): waits for the webhook to activate the card, for up
 * to CONFIRM_TIMEOUT_MS. The parameter is removed so a reload does not wait again.
 */
function useReturnFromCheckout(returned: boolean) {
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (!returned) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('checkout');
    url.searchParams.delete('fake_checkout');
    window.history.replaceState(window.history.state, '', url.toString());
    const timer = setTimeout(() => setTimedOut(true), CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [returned]);
  return { returned, timedOut };
}

/** Hospital admins: plan, usage, the card subscription (Dodo Payments), and past payments. */
export function BillingPage({ returnedFromCheckout = false }: { returnedFromCheckout?: boolean }) {
  const checkout = useReturnFromCheckout(returnedFromCheckout);
  const billing = useBilling({ confirming: checkout.returned && !checkout.timedOut });
  const t = useTranslations('billing.pay');
  if (billing.isPending) return <LoadingState />;
  if (billing.isError)
    return <ErrorState error={billing.error} onRetry={() => void billing.refetch()} />;
  const { subscription, payments } = billing.data;
  const live = subscription.card?.live === true;
  return (
    <div className="flex flex-col gap-6">
      {checkout.returned && (
        <div aria-live="polite">
          {live ? (
            <Alert tone="success">{t('confirmed')}</Alert>
          ) : checkout.timedOut ? (
            <Alert tone="info">{t('notConfirmed')}</Alert>
          ) : (
            <Alert tone="info">{t('confirming')}</Alert>
          )}
        </div>
      )}
      <SubscriptionCard subscription={subscription} />
      {!subscription.billingExempt &&
        (live ? (
          <CardSubscriptionCard subscription={subscription} />
        ) : (
          <SubscribeCard subscription={subscription} />
        ))}
      {payments && payments.length > 0 && <PaymentsCard payments={payments} />}
    </div>
  );
}

export function SubscriptionCard({ subscription: s }: { subscription: SubscriptionDto }) {
  const t = useTranslations('billing');
  const f = useBillingFormat();
  const plan = PLANS[s.plan];
  return (
    <Card>
      <CardHeader
        title={t('current.title', { plan: t(`plans.${s.plan}.name`) })}
        description={
          s.state === 'EXEMPT'
            ? t('current.exempt')
            : s.state === 'PAUSED'
              ? t('current.paused')
              : s.periodEnd
                ? t(s.state === 'TRIAL' ? 'current.trialUntil' : 'current.until', {
                    date: f.date(s.periodEnd),
                  })
                : undefined
        }
        actions={<StateBadge state={s.state} />}
      />
      <CardBody className="grid gap-6 sm:grid-cols-2">
        <UsageMeter label={t('usage.doctors')} value={s.usage.doctors} max={plan.maxDoctors} />
        <UsageMeter
          label={t('usage.conversations')}
          value={s.usage.conversationsThisMonth}
          max={plan.monthlyConversations}
        />
        {s.state === 'GRACE' && s.pausesAt && (
          <div className="sm:col-span-2">
            <Alert tone="danger">{t('current.grace', { date: f.date(s.pausesAt) })}</Alert>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** The three plans as radio cards. */
function PlanOptions({
  value,
  current,
  onChange,
}: {
  value: PlanTier;
  current: PlanTier;
  onChange: (plan: PlanTier) => void;
}) {
  const t = useTranslations('billing');
  const f = useBillingFormat();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-3 text-sm font-medium">{t('pay.plan')}</legend>
      <div className="grid gap-3 md:grid-cols-3">
        {PLAN_TIERS.map((tier) => {
          const def = PLANS[tier];
          const selected = value === tier;
          return (
            <label
              key={tier}
              className={cn(
                'flex cursor-pointer flex-col gap-2 rounded-xl border p-4',
                selected ? 'border-brand-700 ring-2 ring-brand-700/20' : 'border-line',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold">
                  <input
                    type="radio"
                    name="plan"
                    value={tier}
                    checked={selected}
                    onChange={() => onChange(tier)}
                    className="size-4 accent-brand-700"
                  />
                  {t(`plans.${tier}.name`)}
                </span>
                {tier === current && <Badge tone="brand">{t('pay.currentPlan')}</Badge>}
              </span>
              <span className="font-display text-xl font-bold tabular-nums">
                {f.money(def.monthlyPriceCents)}
                <span className="text-sm font-normal text-ink-muted"> {t('pay.perMonth')}</span>
              </span>
              <ul className="flex flex-col gap-1 text-sm text-ink-muted">
                <li>
                  {def.maxDoctors === null
                    ? t('plans.unlimitedDoctors')
                    : t('plans.doctors', { count: def.maxDoctors })}
                </li>
                <li>{t('plans.conversations', { count: def.monthlyConversations })}</li>
                {(['WEB', 'WHATSAPP', 'VOICE'] as const).map((c) => (
                  <li
                    key={c}
                    className={cn(
                      'flex items-center gap-1',
                      !def.channels.includes(c) && 'line-through opacity-60',
                    )}
                  >
                    {def.channels.includes(c) && (
                      <Check aria-hidden="true" className="size-4 text-success" />
                    )}
                    {t(`plans.channel.${c}`)}
                    {!def.channels.includes(c) && (
                      <span className="sr-only">{t('plans.notIncluded')}</span>
                    )}
                  </li>
                ))}
              </ul>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** No live card subscription: pick a plan and go to Dodo's hosted checkout. */
function SubscribeCard({ subscription }: { subscription: SubscriptionDto }) {
  const t = useTranslations('billing.pay');
  const f = useBillingFormat();
  const errorMessage = useErrorMessage();
  const start = useStartCheckout();
  const now = useNow();
  const [plan, setPlan] = useState<PlanTier>(subscription.plan);
  // What the API passes to Dodo as a trial: the rest of the current trial or paid period.
  const firstChargeAt =
    subscription.periodEnd && new Date(subscription.periodEnd).getTime() > now
      ? subscription.periodEnd
      : null;
  const price = f.money(PLANS[plan].monthlyPriceCents);

  return (
    <Card>
      <CardHeader title={t('title')} description={t('description')} />
      <CardBody className="flex flex-col gap-6">
        <PlanOptions value={plan} current={subscription.plan} onChange={setPlan} />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink-muted">
            {firstChargeAt
              ? t('firstChargeLater', { date: f.date(firstChargeAt) })
              : t('firstChargeNow', { amount: price })}
          </p>
          <Button
            type="button"
            loading={start.isPending || start.isSuccess}
            onClick={() => start.mutate({ plan })}
          >
            <CreditCard aria-hidden="true" className="size-4" />
            {t('submit', { amount: price })}
          </Button>
        </div>
        {start.isError && <Alert tone="danger">{errorMessage(start.error)}</Alert>}
        <p className="text-xs text-ink-muted">{t('pricesCurrency')}</p>
      </CardBody>
    </Card>
  );
}

/** A live card subscription: its status, plan changes, the card portal, cancelling. */
function CardSubscriptionCard({ subscription }: { subscription: SubscriptionDto }) {
  const t = useTranslations('billing');
  const f = useBillingFormat();
  const errorMessage = useErrorMessage();
  const card = subscription.card!;
  const portal = useBillingPortal();
  const changePlan = useChangePlan();
  const update = useUpdateCardSubscription();
  const [plan, setPlan] = useState<PlanTier>(subscription.plan);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const failing = card.status === 'on_hold' || card.status === 'past_due';
  const error = portal.error ?? changePlan.error ?? update.error;

  return (
    <Card>
      <CardHeader
        title={t('card.title')}
        description={
          card.nextBillingAt
            ? card.cancelAtPeriodEnd
              ? t('card.endsOn', { date: f.date(card.nextBillingAt) })
              : t('card.nextCharge', { date: f.date(card.nextBillingAt) })
            : undefined
        }
        actions={
          <Badge tone={failing ? 'danger' : card.cancelAtPeriodEnd ? 'warning' : 'success'}>
            {t(`card.statuses.${card.status}`)}
          </Badge>
        }
      />
      <CardBody className="flex flex-col gap-6">
        {failing && <Alert tone="danger">{t('card.failed')}</Alert>}
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            variant={failing ? 'primary' : 'secondary'}
            loading={portal.isPending || portal.isSuccess}
            onClick={() => portal.mutate()}
          >
            <ExternalLink aria-hidden="true" className="size-4" />
            {t('card.manage')}
          </Button>
          {card.cancelAtPeriodEnd ? (
            <Button
              type="button"
              variant="secondary"
              loading={update.isPending}
              onClick={() => update.mutate({ cancelAtPeriodEnd: false })}
            >
              {t('card.resume')}
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setConfirmCancel(true)}>
              {t('card.cancel')}
            </Button>
          )}
        </div>

        {!card.cancelAtPeriodEnd && (
          <div className="flex flex-col gap-4 border-t border-line pt-6">
            <h3 className="font-semibold">{t('card.changePlan')}</h3>
            <PlanOptions value={plan} current={subscription.plan} onChange={setPlan} />
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-ink-muted">{t('card.changeNote')}</p>
              <Button
                type="button"
                disabled={plan === subscription.plan}
                loading={changePlan.isPending}
                onClick={() => changePlan.mutate({ plan })}
              >
                {t('card.changeTo', { plan: t(`plans.${plan}.name`) })}
              </Button>
            </div>
          </div>
        )}

        <div aria-live="polite">
          {error && <Alert tone="danger">{errorMessage(error)}</Alert>}
          {changePlan.isSuccess && !error && <Alert tone="success">{t('card.changed')}</Alert>}
        </div>
      </CardBody>

      <Dialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title={t('card.cancelTitle')}
        description={
          card.nextBillingAt
            ? t('card.cancelText', { date: f.date(card.nextBillingAt) })
            : undefined
        }
      >
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" onClick={() => setConfirmCancel(false)}>
            {t('card.keep')}
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={update.isPending}
            onClick={() =>
              update.mutate(
                { cancelAtPeriodEnd: true },
                { onSettled: () => setConfirmCancel(false) },
              )
            }
          >
            {t('card.cancelConfirm')}
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}

export function PaymentsCard({ payments }: { payments: PaymentDto[] }) {
  const t = useTranslations('billing');
  const f = useBillingFormat();
  return (
    <Card>
      <CardHeader title={t('history.title')} />
      <CardBody>
        <Table>
          <thead>
            <tr>
              <Th>{t('history.date')}</Th>
              <Th>{t('history.plan')}</Th>
              <Th className="text-right">{t('history.amount')}</Th>
              <Th>{t('history.method')}</Th>
              <Th>{t('history.status')}</Th>
              <Th>{t('history.period')}</Th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id}>
                <Td>{f.date(p.createdAt)}</Td>
                <Td>
                  {t(`plans.${p.plan}.name`)} · {t('history.months', { count: p.months })}
                </Td>
                <Td className="text-right tabular-nums">{f.money(p.amount, p.currency)}</Td>
                <Td>
                  {p.method === 'MANUAL'
                    ? (p.note ?? t('history.manual'))
                    : (p.card ?? t('history.card'))}
                </Td>
                <Td>
                  <Badge
                    tone={
                      p.status === 'SUCCEEDED'
                        ? 'success'
                        : p.status === 'PENDING'
                          ? 'info'
                          : 'danger'
                    }
                  >
                    {t(`history.statuses.${p.status}`)}
                  </Badge>
                </Td>
                <Td>
                  {p.periodStart && p.periodEnd
                    ? `${f.date(p.periodStart)} – ${f.date(p.periodEnd)}`
                    : '—'}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </CardBody>
    </Card>
  );
}
