'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import type { AppointmentDto } from '@mediagent/shared';

import { StatusBadge } from '@/components/common/StatusBadge';
import { formatDateTime, formatTime } from '@/lib/format';

interface AppointmentCardProps {
  appointment: AppointmentDto;
  timeZone: string;
  actions?: ReactNode;
}

/** Patient-facing summary of one appointment, with optional actions underneath. */
export function AppointmentCard({ appointment, timeZone, actions }: AppointmentCardProps) {
  const t = useTranslations('appointments');
  const locale = useLocale();
  return (
    <article className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold tabular-nums">
            {formatDateTime(appointment.startsAt, locale, timeZone)} –{' '}
            {formatTime(appointment.endsAt, locale, timeZone)}
          </h3>
          <p className="text-sm text-ink-muted">
            {appointment.doctorName}
            {appointment.departmentName && ` · ${appointment.departmentName}`}
          </p>
        </div>
        <StatusBadge status={appointment.status} />
      </div>
      {appointment.status === 'CANCELLED' && appointment.cancelReason && (
        <p className="text-sm text-ink-muted">
          {t('cancelReason', { reason: appointment.cancelReason })}
        </p>
      )}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </article>
  );
}
