'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { Card, CardHeader } from '@/components/ui/Card';
import { useAppointments } from '@/features/appointments/api';
import { AppointmentActions } from '@/features/appointments/AppointmentActions';
import { AppointmentsBoard } from '@/features/appointments/AppointmentsBoard';
import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { WithTimeZone } from '@/features/reception/DeskPage';
import { formatDateTime } from '@/lib/format';

import { useMyDoctor } from './api';

/** A doctor's day: booking requests waiting for approval, then the day's appointments. */
export function DoctorSchedule() {
  const t = useTranslations('doctorSchedule');
  const mine = useMyDoctor();

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {mine.isPending ? (
        <LoadingState />
      ) : mine.isError ? (
        <ErrorState error={mine.error} onRetry={() => void mine.refetch()} />
      ) : !mine.data ? (
        <EmptyState>{t('noProfile')}</EmptyState>
      ) : (
        <WithTimeZone>
          {(timeZone) => (
            <div className="flex flex-col gap-6">
              {mine.data?.requiresApproval && <PendingRequests timeZone={timeZone} />}
              <AppointmentsBoard timeZone={timeZone} showDoctor={false} />
            </div>
          )}
        </WithTimeZone>
      )}
    </>
  );
}

function PendingRequests({ timeZone }: { timeZone: string }) {
  const t = useTranslations('doctorSchedule');
  const locale = useLocale();
  const scope = useHospitalApi();
  const [from] = useState(() => new Date().toISOString());
  const pending = useAppointments(scope, { from, status: 'PENDING' });

  return (
    <Card>
      <CardHeader title={t('requests')} description={t('requestsDescription')} />
      {pending.isPending ? (
        <div className="px-6">
          <LoadingState />
        </div>
      ) : pending.isError ? (
        <div className="px-6">
          <ErrorState error={pending.error} onRetry={() => void pending.refetch()} />
        </div>
      ) : pending.data.length === 0 ? (
        <EmptyState>{t('noRequests')}</EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {pending.data.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6"
            >
              <div className="text-sm">
                <p className="font-medium tabular-nums">
                  {formatDateTime(a.startsAt, locale, timeZone)}
                </p>
                <p className="text-ink-muted">{a.patientName ?? a.patientPhone}</p>
              </div>
              <AppointmentActions appointment={a} timeZone={timeZone} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
