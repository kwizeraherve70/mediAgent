'use client';

import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Circle, ExternalLink, Rocket } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { OnboardingStep } from '@mediagent/shared';

import { ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button, buttonClasses } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { useCurrentHospital } from '@/features/auth/useCurrentHospital';
import { useGoLive, useOnboarding } from '@/features/billing/api';
import { DepartmentsManager } from '@/features/departments/DepartmentsManager';
import { DoctorsList } from '@/features/doctors/DoctorsList';
import { BookingPolicySettings, HospitalSettings } from '@/features/hospital/HospitalSettings';
import { Link } from '@/i18n/navigation';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/cn';

const STEPS = ['account', 'hospital', 'departments', 'doctors', 'policy', 'live'] as const;
type Step = (typeof STEPS)[number];

/** Which checklist items each wizard step completes. */
const CHECKS: Record<Step, OnboardingStep[]> = {
  account: ['emailVerified'],
  hospital: ['profile', 'hours'],
  departments: ['departments'],
  doctors: ['doctors', 'schedules'],
  policy: [],
  live: [],
};

/**
 * The setup wizard after sign-up: the same settings screens as the admin pages, one step at a
 * time, ending with "Go live" (patients can find the hospital from then on).
 */
export function SetupWizard() {
  const t = useTranslations('setup');
  const onboarding = useOnboarding();
  const [step, setStep] = useState<Step>('account');

  if (onboarding.isPending) return <LoadingState />;
  if (onboarding.isError)
    return <ErrorState error={onboarding.error} onRetry={() => void onboarding.refetch()} />;
  const status = onboarding.data;
  const done = (s: Step) =>
    s === 'live' ? status.published : CHECKS[s].every((check) => status.steps[check]);
  const index = STEPS.indexOf(step);
  const go = (next: Step) => {
    setStep(next);
    void onboarding.refetch();
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
      <nav aria-label={t('stepsLabel')}>
        <ol className="flex flex-col gap-1">
          {STEPS.map((s, i) => (
            <li key={s}>
              <button
                type="button"
                onClick={() => go(s)}
                aria-current={s === step ? 'step' : undefined}
                className={cn(
                  'flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium',
                  s === step ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:bg-canvas',
                )}
              >
                {done(s) ? (
                  <CheckCircle2 aria-hidden="true" className="size-5 shrink-0 text-success" />
                ) : (
                  <Circle aria-hidden="true" className="size-5 shrink-0" />
                )}
                <span>
                  <span className="sr-only">{t('stepOf', { n: i + 1, total: STEPS.length })} </span>
                  {t(`steps.${s}.title`)}
                  <span className="sr-only"> — {done(s) ? t('done') : t('todo')}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="flex min-w-0 flex-col gap-4">
        <div>
          <p className="text-sm font-medium text-ink-muted">
            {t('stepOf', { n: index + 1, total: STEPS.length })}
          </p>
          <h2 className="font-display text-xl font-semibold">{t(`steps.${step}.title`)}</h2>
          <p className="mt-1 text-sm text-ink-muted">{t(`steps.${step}.description`)}</p>
        </div>

        {step === 'account' && <AccountStep verified={status.steps.emailVerified} />}
        {step === 'hospital' && <HospitalSettings />}
        {step === 'departments' && <DepartmentsManager />}
        {step === 'doctors' && (
          <>
            {status.steps.doctors && !status.steps.schedules && (
              <Alert tone="info">{t('steps.doctors.hoursHint')}</Alert>
            )}
            <DoctorsList />
          </>
        )}
        {step === 'policy' && <BookingPolicySettings />}
        {step === 'live' && <GoLiveStep steps={status.steps} published={status.published} />}

        <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-4">
          <Button
            variant="ghost"
            disabled={index === 0}
            onClick={() => go(STEPS[index - 1] ?? 'account')}
          >
            {t('back')}
          </Button>
          {index < STEPS.length - 1 && (
            <Button onClick={() => go(STEPS[index + 1] ?? 'live')}>{t('next')}</Button>
          )}
        </div>
      </div>
    </div>
  );
}

function AccountStep({ verified }: { verified: boolean }) {
  const t = useTranslations('setup.steps.account');
  const errorMessage = useErrorMessage();
  const resend = useMutation({
    mutationFn: () => api('/auth/email/verification', { method: 'POST' }),
  });
  if (verified) return <Alert tone="success">{t('verified')}</Alert>;
  return (
    <Card>
      <CardBody className="flex flex-col items-start gap-3">
        <p className="text-sm">{t('checkInbox')}</p>
        <Button
          variant="secondary"
          size="sm"
          loading={resend.isPending}
          onClick={() => resend.mutate()}
        >
          {t('resend')}
        </Button>
        {resend.isSuccess && <Alert tone="success">{t('resent')}</Alert>}
        {resend.isError && <Alert tone="danger">{errorMessage(resend.error)}</Alert>}
      </CardBody>
    </Card>
  );
}

function GoLiveStep({
  steps,
  published,
}: {
  steps: Record<OnboardingStep, boolean>;
  published: boolean;
}) {
  const t = useTranslations('setup');
  const errorMessage = useErrorMessage();
  const { current } = useCurrentHospital();
  const goLive = useGoLive();
  const missing = (Object.keys(steps) as OnboardingStep[]).filter((s) => !steps[s]);
  const publicPage = `/h/${current?.hospitalSlug ?? ''}`;

  if (published) {
    return (
      <Card>
        <CardBody className="flex flex-col items-start gap-3">
          <Alert tone="success">{t('live.done')}</Alert>
          <div className="flex flex-wrap gap-2">
            <Link href={publicPage} className={buttonClasses('secondary', 'sm')} target="_blank">
              <ExternalLink aria-hidden="true" className="size-4" />
              {t('live.openPage')}
            </Link>
            <Link href="/dashboard/admin/billing" className={buttonClasses('ghost', 'sm')}>
              {t('live.billing')}
            </Link>
          </div>
        </CardBody>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader title={t('live.checklist')} />
      <CardBody className="flex flex-col items-start gap-4">
        <ul className="flex flex-col gap-2">
          {(Object.keys(steps) as OnboardingStep[]).map((s) => (
            <li key={s} className="flex items-center gap-2 text-sm">
              {steps[s] ? (
                <CheckCircle2 aria-hidden="true" className="size-5 text-success" />
              ) : (
                <Circle aria-hidden="true" className="size-5 text-ink-muted" />
              )}
              {t(`checks.${s}`)}
              <span className="sr-only"> — {steps[s] ? t('done') : t('todo')}</span>
            </li>
          ))}
        </ul>
        {goLive.isError && <Alert tone="danger">{errorMessage(goLive.error)}</Alert>}
        <Button
          disabled={missing.length > 0}
          loading={goLive.isPending}
          onClick={() => goLive.mutate()}
        >
          <Rocket aria-hidden="true" className="size-4" />
          {t('live.submit')}
        </Button>
        {missing.length > 0 && <p className="text-sm text-ink-muted">{t('live.finishFirst')}</p>}
      </CardBody>
    </Card>
  );
}
