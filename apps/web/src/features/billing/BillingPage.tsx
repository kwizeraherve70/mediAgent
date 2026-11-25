'use client';

import { Check, Smartphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import {
  BILLING_MONTH_OPTIONS,
  PLANS,
  PLAN_TIERS,
  mobileMoneyPhoneSchema,
  planPrice,
  type PaymentDto,
  type PlanTier,
  type SubscriptionDto,
} from '@mediagent/shared';

import { ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Input, Select } from '@/components/ui/Input';
import { Table, Td, Th } from '@/components/ui/Table';
import { cn } from '@/lib/cn';

import { useBilling, usePayment, useStartPayment } from './api';
import { StateBadge, UsageMeter, useBillingFormat } from './parts';

/** Hospital admins: plan, usage, paying with MTN MoMo / Airtel Money, and past payments. */
export function BillingPage() {
  const billing = useBilling();
  if (billing.isPending) return <LoadingState />;
  if (billing.isError)
    return <ErrorState error={billing.error} onRetry={() => void billing.refetch()} />;
  const { subscription, payments } = billing.data;
  return (
    <div className="flex flex-col gap-6">
      <SubscriptionCard subscription={subscription} />
      {!subscription.billingExempt && <PayCard subscription={subscription} />}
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

function PayCard({ subscription }: { subscription: SubscriptionDto }) {
  const t = useTranslations('billing');
  const f = useBillingFormat();
  const errorMessage = useErrorMessage();
  const start = useStartPayment();
  const [plan, setPlan] = useState<PlanTier>(subscription.plan);
  const [months, setMonths] = useState<(typeof BILLING_MONTH_OPTIONS)[number]>(1);
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string | undefined>();
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const payment = usePayment(paymentId);
  const status = payment.data?.status ?? (paymentId ? 'PENDING' : null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = mobileMoneyPhoneSchema.safeParse(phone);
    if (!parsed.success) {
      setPhoneError(t('pay.phoneInvalid'));
      return;
    }
    setPhoneError(undefined);
    start.mutate({ plan, months, phone: parsed.data }, { onSuccess: (p) => setPaymentId(p.id) });
  };

  return (
    <Card>
      <CardHeader title={t('pay.title')} description={t('pay.description')} />
      <CardBody className="flex flex-col gap-6">
        <fieldset>
          <legend className="mb-3 text-sm font-medium">{t('pay.plan')}</legend>
          <div className="grid gap-3 md:grid-cols-3">
            {PLAN_TIERS.map((tier) => {
              const def = PLANS[tier];
              const selected = plan === tier;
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
                        onChange={() => setPlan(tier)}
                        className="size-4 accent-brand-700"
                      />
                      {t(`plans.${tier}.name`)}
                    </span>
                    {tier === subscription.plan && (
                      <Badge tone="brand">{t('pay.currentPlan')}</Badge>
                    )}
                  </span>
                  <span className="font-display text-xl font-bold tabular-nums">
                    {f.rwf(def.monthlyPriceRwf)}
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

        <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-3 sm:items-start">
          <Field id="months" label={t('pay.months')}>
            <Select
              value={months}
              onChange={(e) => setMonths(Number(e.target.value) as typeof months)}
            >
              {BILLING_MONTH_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {t('pay.monthsOption', { count: m })}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="phone"
            label={t('pay.phone')}
            hint={t('pay.phoneHint')}
            error={phoneError}
            required
          >
            <Input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="078 123 4567"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <div className="flex flex-col gap-2 sm:pt-7">
            <Button type="submit" loading={start.isPending} disabled={status === 'PENDING'}>
              <Smartphone aria-hidden="true" className="size-4" />
              {t('pay.submit', { amount: f.rwf(planPrice(plan, months)) })}
            </Button>
          </div>
        </form>

        {start.isError && <Alert tone="danger">{errorMessage(start.error)}</Alert>}
        <div aria-live="polite">
          {status === 'PENDING' && <Alert tone="info">{t('pay.pending')}</Alert>}
          {status === 'SUCCEEDED' && payment.data?.periodEnd && (
            <Alert tone="success">
              {t('pay.succeeded', { date: f.date(payment.data.periodEnd) })}
            </Alert>
          )}
          {(status === 'FAILED' || status === 'EXPIRED') && (
            <Alert tone="danger">{t(`pay.${status === 'FAILED' ? 'failed' : 'expired'}`)}</Alert>
          )}
        </div>
        <p className="text-xs text-ink-muted">{t('pay.pricesDraft')}</p>
      </CardBody>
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
                  {t(`plans.${p.plan}.name`)} · {t('pay.monthsOption', { count: p.months })}
                </Td>
                <Td className="text-right tabular-nums">{f.rwf(p.amountRwf)}</Td>
                <Td>
                  {p.method === 'MANUAL'
                    ? (p.note ?? t('history.manual'))
                    : [p.network?.toUpperCase(), p.phone].filter(Boolean).join(' ')}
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
