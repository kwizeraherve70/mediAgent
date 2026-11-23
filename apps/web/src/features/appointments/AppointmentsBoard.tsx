'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';

import { APPOINTMENT_STATUSES, type AppointmentStatusDto } from '@mediagent/shared';

import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Input';
import { Table, Td, Th } from '@/components/ui/Table';
import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { useDoctors } from '@/features/doctors/api';
import { formatTime } from '@/lib/format';
import { localDateOf, localDayBoundsUtc } from '@/lib/time';

import { useAppointments } from './api';
import { AppointmentActions } from './AppointmentActions';
import { DayNavigator } from './DayNavigator';

const BOARD_STATUSES = APPOINTMENT_STATUSES.filter((s) => s !== 'HELD');

interface AppointmentsBoardProps {
  timeZone: string;
  /** Reception and admins filter by doctor; a doctor's own board has no doctor column. */
  showDoctor: boolean;
}

/** One hospital-local day of appointments, with the actions staff take during the day. */
export function AppointmentsBoard({ timeZone, showDoctor }: AppointmentsBoardProps) {
  const t = useTranslations('appointments.board');
  const tChannel = useTranslations('channel');
  const tStatus = useTranslations('status');
  const locale = useLocale();
  const scope = useHospitalApi();
  const [today] = useState(() => localDateOf(new Date(), timeZone));
  const [date, setDate] = useState(today);
  const [doctorId, setDoctorId] = useState('');
  const [status, setStatus] = useState<AppointmentStatusDto | ''>('');

  const bounds = useMemo(() => localDayBoundsUtc(date, timeZone), [date, timeZone]);
  const list = useAppointments(scope, {
    ...bounds,
    ...(doctorId && { doctorId }),
    ...(status && { status }),
  });

  const counts = useMemo(() => {
    const map = new Map<AppointmentStatusDto, number>();
    for (const a of list.data ?? []) map.set(a.status, (map.get(a.status) ?? 0) + 1);
    return map;
  }, [list.data]);

  return (
    <Card>
      <div className="flex flex-col gap-4 border-b border-line px-4 py-4 sm:px-6">
        <DayNavigator date={date} today={today} onChange={setDate} />
        <div className="flex flex-wrap items-end gap-3">
          {showDoctor && <DoctorFilter value={doctorId} onChange={setDoctorId} />}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="board-status" className="text-sm font-medium">
              {t('status')}
            </label>
            <Select
              id="board-status"
              value={status}
              onChange={(event) => setStatus(event.target.value as AppointmentStatusDto | '')}
              className="min-h-9 w-auto"
            >
              <option value="">{t('allStatuses')}</option>
              {BOARD_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {tStatus(s)}
                </option>
              ))}
            </Select>
          </div>
          {list.data && list.data.length > 0 && (
            <p className="text-sm text-ink-muted" aria-live="polite">
              {t('total', { count: list.data.length })}
              {BOARD_STATUSES.filter((s) => counts.get(s)).map(
                (s) => ` · ${tStatus(s)}: ${counts.get(s)}`,
              )}
            </p>
          )}
        </div>
      </div>

      {list.isPending ? (
        <div className="px-6">
          <LoadingState />
        </div>
      ) : list.isError ? (
        <div className="px-6">
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        </div>
      ) : list.data.length === 0 ? (
        <EmptyState>{t('empty')}</EmptyState>
      ) : (
        <Table>
          <caption className="sr-only">{t('caption')}</caption>
          <thead>
            <tr>
              <Th>{t('columns.time')}</Th>
              <Th>{t('columns.patient')}</Th>
              {showDoctor && <Th className="hidden md:table-cell">{t('columns.doctor')}</Th>}
              <Th>{t('columns.status')}</Th>
              <Th className="hidden lg:table-cell">{t('columns.channel')}</Th>
              <Th className="text-right">{t('columns.actions')}</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((a) => (
              <tr key={a.id}>
                <Td className="font-medium whitespace-nowrap tabular-nums">
                  {formatTime(a.startsAt, locale, timeZone)}–
                  {formatTime(a.endsAt, locale, timeZone)}
                </Td>
                <Td>
                  <span className="block font-medium">{a.patientName ?? t('noName')}</span>
                  <span className="block break-all text-ink-muted tabular-nums">
                    {a.patientEmail ?? a.patientPhone}
                  </span>
                </Td>
                {showDoctor && (
                  <Td className="hidden md:table-cell">
                    <span className="block">{a.doctorName}</span>
                    {a.departmentName && (
                      <span className="block text-ink-muted">{a.departmentName}</span>
                    )}
                  </Td>
                )}
                <Td>
                  <StatusBadge status={a.status} />
                </Td>
                <Td className="hidden lg:table-cell">{tChannel(a.channel)}</Td>
                <Td>
                  <AppointmentActions appointment={a} timeZone={timeZone} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

function DoctorFilter({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const t = useTranslations('appointments.board');
  const doctors = useDoctors();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="board-doctor" className="text-sm font-medium">
        {t('doctor')}
      </label>
      {/* Registered only once options exist, so the value isn't lost (see code standards). */}
      <Select
        id="board-doctor"
        value={doctors.data ? value : ''}
        disabled={!doctors.data}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-9 w-auto"
      >
        <option value="">{t('allDoctors')}</option>
        {doctors.data?.map((d) => (
          <option key={d.id} value={d.id}>
            {d.fullName}
          </option>
        ))}
      </Select>
    </div>
  );
}
