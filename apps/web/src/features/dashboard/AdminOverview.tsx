'use client';

import { useQueries } from '@tanstack/react-query';
import { CheckCircle2, Circle } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { WeeklyScheduleDto } from '@mediagent/shared';

import { buttonClasses } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { useOnboarding } from '@/features/billing/api';
import { useDepartments } from '@/features/departments/api';
import { useDoctors } from '@/features/doctors/api';
import { useHospital } from '@/features/hospital/api';
import { useStaff } from '@/features/staff/api';
import { Link } from '@/i18n/navigation';
import { api } from '@/lib/api/client';

export function AdminOverview() {
  const t = useTranslations('admin.overview');
  const { base, hospitalId } = useHospitalApi();
  const hospital = useHospital();
  const departments = useDepartments();
  const doctors = useDoctors();
  const staff = useStaff();
  const onboarding = useOnboarding();

  const schedules = useQueries({
    queries: (doctors.data ?? []).map((doctor) => ({
      queryKey: ['schedule', hospitalId, doctor.id],
      queryFn: () => api<WeeklyScheduleDto>(`${base}/doctors/${doctor.id}/schedule`),
    })),
  });

  const steps = [
    {
      key: 'hospital',
      href: '/dashboard/admin/hospital',
      done: Boolean(hospital.data?.address && hospital.data.phone),
    },
    {
      key: 'departments',
      href: '/dashboard/admin/departments',
      done: (departments.data?.length ?? 0) > 0,
    },
    { key: 'doctors', href: '/dashboard/admin/doctors', done: (doctors.data?.length ?? 0) > 0 },
    {
      key: 'schedule',
      href: '/dashboard/admin/doctors',
      done:
        (doctors.data?.length ?? 0) > 0 &&
        schedules.every((s) => (s.data?.workingHours.length ?? 0) > 0),
    },
  ] as const;

  const counts = [
    { key: 'departments', value: departments.data?.length },
    { key: 'doctors', value: doctors.data?.length },
    { key: 'staff', value: staff.data?.length },
  ] as const;

  return (
    <div className="flex flex-col gap-6">
      {onboarding.data && !onboarding.data.published && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-700/30 bg-brand-50 px-4 py-4">
          <div>
            <p className="font-semibold text-brand-700">{t('notLive.title')}</p>
            <p className="text-sm text-ink-muted">{t('notLive.description')}</p>
          </div>
          <Link href="/dashboard/admin/setup" className={buttonClasses()}>
            {t('notLive.action')}
          </Link>
        </div>
      )}
      <dl className="grid gap-4 sm:grid-cols-3">
        {counts.map((c) => (
          <div key={c.key} className="rounded-xl border border-line bg-surface px-4 py-4">
            <dt className="text-sm text-ink-muted">{t(`counts.${c.key}`)}</dt>
            <dd className="mt-1 font-display text-3xl font-bold tabular-nums">{c.value ?? '—'}</dd>
          </div>
        ))}
      </dl>
      <Card>
        <CardHeader title={t('setupTitle')} />
        <CardBody>
          <ol className="flex flex-col gap-3">
            {steps.map((step) => (
              <li key={step.key} className="flex items-center gap-3">
                {step.done ? (
                  <CheckCircle2 aria-hidden="true" className="size-5 text-success" />
                ) : (
                  <Circle aria-hidden="true" className="size-5 text-ink-muted" />
                )}
                <Link href={step.href} className="font-medium hover:text-brand-700 hover:underline">
                  {t(`steps.${step.key}`)}
                </Link>
                <span className="sr-only">— {step.done ? t('done') : t('todo')}</span>
              </li>
            ))}
          </ol>
        </CardBody>
      </Card>
    </div>
  );
}
