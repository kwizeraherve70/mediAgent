'use client';

import { useLocale } from 'next-intl';

import type { AppointmentDto } from '@mediagent/shared';

import { formatDateTime, formatTime } from '@/lib/format';

/** One-line recap used at the top of dialogs. */
export function AppointmentSummary({
  appointment,
  timeZone,
}: {
  appointment: AppointmentDto;
  timeZone: string;
}) {
  const locale = useLocale();
  return (
    <div className="rounded-lg bg-canvas px-3 py-2 text-sm">
      <p className="font-medium tabular-nums">
        {formatDateTime(appointment.startsAt, locale, timeZone)} –{' '}
        {formatTime(appointment.endsAt, locale, timeZone)}
      </p>
      <p className="text-ink-muted">
        {appointment.doctorName}
        {appointment.departmentName && ` · ${appointment.departmentName}`}
        {appointment.patientName && ` · ${appointment.patientName}`}
      </p>
    </div>
  );
}
