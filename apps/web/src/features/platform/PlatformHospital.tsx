'use client';

import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import {
  BILLING_CURRENCY,
  PLAN_TIERS,
  planPrice,
  toMajorUnits,
  toMinorUnits,
  type PlanTier,
  type PlatformHospitalDto,
} from '@mediagent/shared';

import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Checkbox, Input, Select } from '@/components/ui/Input';
import {
  usePlatformHospital,
  useRecordPayment,
  useUpdateSubscription,
} from '@/features/billing/api';
import { PaymentsCard, SubscriptionCard } from '@/features/billing/BillingPage';
import { Link } from '@/i18n/navigation';

import { SuperAdminGate } from './PlatformConsole';

/** "2026-12-31" → end of that day in Kigali (UTC+2), as the API expects. */
const endOfKigaliDay = (date: string) => `${date}T23:59:00+02:00`;
const kigaliDate = (iso: string | null) =>
  iso ? new Date(new Date(iso).getTime() + 2 * 3_600_000).toISOString().slice(0, 10) : '';

export function PlatformHospital({ hospitalId }: { hospitalId: string }) {
  const t = useTranslations('platform');
  const detail = usePlatformHospital(hospitalId);
  return (
    <SuperAdminGate>
      <Link
        href="/platform"
        className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t('back')}
      </Link>
      {detail.isPending ? (
        <LoadingState />
      ) : detail.isError ? (
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <>
          <PageHeader
            title={detail.data.hospital.name}
            description={`/h/${detail.data.hospital.slug} · ${detail.data.hospital.admins
              .map((a) => `${a.fullName} <${a.email}>`)
              .join(', ')}`}
          />
          <div className="flex flex-col gap-6">
            <SubscriptionCard subscription={detail.data.hospital.subscription} />
            <div className="grid gap-6 lg:grid-cols-2">
              <SubscriptionForm hospital={detail.data.hospital} />
              <ManualPaymentForm hospitalId={hospitalId} />
            </div>
            <SuspendCard hospital={detail.data.hospital} />
            {detail.data.payments.length > 0 && <PaymentsCard payments={detail.data.payments} />}
          </div>
        </>
      )}
    </SuperAdminGate>
  );
}

function SubscriptionForm({ hospital }: { hospital: PlatformHospitalDto }) {
  const t = useTranslations('platform.subscription');
  const tb = useTranslations('billing');
  const errorMessage = useErrorMessage();
  const update = useUpdateSubscription(hospital.id);
  const s = hospital.subscription;
  const [plan, setPlan] = useState<PlanTier>(s.plan);
  const [exempt, setExempt] = useState(s.billingExempt);
  const [trial, setTrial] = useState(kigaliDate(s.trialEndsAt));
  const [paid, setPaid] = useState(kigaliDate(s.paidUntil));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    update.mutate({
      plan,
      billingExempt: exempt,
      trialEndsAt: trial ? endOfKigaliDay(trial) : null,
      paidUntil: paid ? endOfKigaliDay(paid) : null,
    });
  };

  return (
    <Card>
      <CardHeader title={t('title')} description={t('description')} />
      <CardBody>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field id="plan" label={t('plan')}>
            <Select value={plan} onChange={(e) => setPlan(e.target.value as PlanTier)}>
              {PLAN_TIERS.map((p) => (
                <option key={p} value={p}>
                  {tb(`plans.${p}.name`)}
                </option>
              ))}
            </Select>
          </Field>
          <Checkbox
            id="exempt"
            label={t('exempt')}
            hint={t('exemptHint')}
            checked={exempt}
            onChange={(e) => setExempt(e.target.checked)}
          />
          <Field id="trialEndsAt" label={t('trialEndsAt')} hint={t('dateHint')}>
            <Input type="date" value={trial} onChange={(e) => setTrial(e.target.value)} />
          </Field>
          <Field id="paidUntil" label={t('paidUntil')} hint={t('dateHint')}>
            <Input type="date" value={paid} onChange={(e) => setPaid(e.target.value)} />
          </Field>
          {update.isError && <Alert tone="danger">{errorMessage(update.error)}</Alert>}
          {update.isSuccess && <Alert tone="success">{t('saved')}</Alert>}
          <Button type="submit" loading={update.isPending} className="self-start">
            {t('save')}
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

function ManualPaymentForm({ hospitalId }: { hospitalId: string }) {
  const t = useTranslations('platform.manual');
  const tb = useTranslations('billing');
  const errorMessage = useErrorMessage();
  const record = useRecordPayment(hospitalId);
  const [plan, setPlan] = useState<PlanTier>('STANDARD');
  const [months, setMonths] = useState(1);
  // Typed in dollars (e.g. 32.97); sent in cents.
  const dollars = (p: PlanTier, m: number) =>
    String(toMajorUnits(planPrice(p, m), BILLING_CURRENCY));
  const [amount, setAmount] = useState<string>(dollars('STANDARD', 1));
  const [note, setNote] = useState('');

  const reprice = (p: PlanTier, m: number) => setAmount(dollars(p, m));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    record.mutate(
      { plan, months, amountCents: toMinorUnits(Number(amount), BILLING_CURRENCY), note },
      { onSuccess: () => setNote('') },
    );
  };

  return (
    <Card>
      <CardHeader title={t('title')} description={t('description')} />
      <CardBody>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="manual-plan" label={t('plan')}>
              <Select
                value={plan}
                onChange={(e) => {
                  const p = e.target.value as PlanTier;
                  setPlan(p);
                  reprice(p, months);
                }}
              >
                {PLAN_TIERS.map((p) => (
                  <option key={p} value={p}>
                    {tb(`plans.${p}.name`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="manual-months" label={t('months')}>
              <Input
                type="number"
                min={1}
                max={24}
                value={months}
                onChange={(e) => {
                  const m = Math.max(1, Math.min(24, Number(e.target.value) || 1));
                  setMonths(m);
                  reprice(plan, m);
                }}
              />
            </Field>
          </div>
          <Field id="manual-amount" label={t('amount')}>
            <Input
              type="number"
              min={0}
              step={0.01}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field id="manual-note" label={t('note')} hint={t('noteHint')} required>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {record.isError && <Alert tone="danger">{errorMessage(record.error)}</Alert>}
          {record.isSuccess && <Alert tone="success">{t('saved')}</Alert>}
          <Button
            type="submit"
            loading={record.isPending}
            disabled={note.trim().length < 2}
            className="self-start"
          >
            {t('submit')}
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

function SuspendCard({ hospital }: { hospital: PlatformHospitalDto }) {
  const t = useTranslations('platform.suspend');
  const errorMessage = useErrorMessage();
  const update = useUpdateSubscription(hospital.id);
  const [confirming, setConfirming] = useState(false);
  return (
    <Card>
      <CardHeader
        title={hospital.isActive ? t('title') : t('suspendedTitle')}
        description={hospital.isActive ? t('description') : t('suspendedDescription')}
      />
      <CardBody className="flex flex-col items-start gap-3">
        {hospital.isActive && !confirming && (
          <Button variant="ghost" onClick={() => setConfirming(true)}>
            {t('suspend')}
          </Button>
        )}
        {hospital.isActive && confirming && (
          <div role="alert" className="flex flex-wrap items-center gap-2">
            <span className="text-sm">{t('confirm', { name: hospital.name })}</span>
            <Button
              variant="danger"
              size="sm"
              loading={update.isPending}
              onClick={() =>
                update.mutate({ isActive: false }, { onSuccess: () => setConfirming(false) })
              }
            >
              {t('suspend')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              {t('cancel')}
            </Button>
          </div>
        )}
        {!hospital.isActive && (
          <Button loading={update.isPending} onClick={() => update.mutate({ isActive: true })}>
            {t('reactivate')}
          </Button>
        )}
        {update.isError && <Alert tone="danger">{errorMessage(update.error)}</Alert>}
      </CardBody>
    </Card>
  );
}
