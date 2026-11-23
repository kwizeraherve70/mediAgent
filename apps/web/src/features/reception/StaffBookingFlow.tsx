'use client';

import { CheckCircle2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import type { AppointmentDto, PatientDto, SlotDto } from '@mediagent/shared';

import { ConfirmBookingCard } from '@/components/common/ConfirmBookingCard';
import { SlotPicker } from '@/components/common/SlotPicker';
import { ErrorState, LoadingState } from '@/components/common/States';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button, buttonClasses } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Select } from '@/components/ui/Input';
import {
  useAvailability,
  useConfirmHold,
  useCreateHold,
  useReleaseHold,
} from '@/features/appointments/api';
import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { useDepartments } from '@/features/departments/api';
import { useDoctors } from '@/features/doctors/api';
import { PatientPicker } from '@/features/patients/PatientPicker';
import { Link } from '@/i18n/navigation';
import { ApiError } from '@/lib/api/client';
import { formatDateTime } from '@/lib/format';
import { addDays, localDateOf } from '@/lib/time';

const WINDOW_DAYS = 14;
const ANY = '';

interface StaffBookingFlowProps {
  timeZone: string;
  initialPatient: PatientDto | null;
}

/** Reception books for a caller or walk-in: patient → doctor → slot → hold → confirm. */
export function StaffBookingFlow({ timeZone, initialPatient }: StaffBookingFlowProps) {
  const t = useTranslations('reception.book');
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const scope = useHospitalApi();
  const departments = useDepartments();
  const doctors = useDoctors();
  const createHold = useCreateHold(scope);
  const confirmHold = useConfirmHold(scope);
  const releaseHold = useReleaseHold(scope);

  const [patient, setPatient] = useState<PatientDto | null>(initialPatient);
  const [departmentId, setDepartmentId] = useState('');
  const [doctorId, setDoctorId] = useState(ANY);
  const [slot, setSlot] = useState<SlotDto | null>(null);
  const [hold, setHold] = useState<AppointmentDto | null>(null);
  const [booked, setBooked] = useState<AppointmentDto | null>(null);
  const [holdError, setHoldError] = useState<unknown>(null);
  const [from] = useState(() => localDateOf(new Date(), timeZone));
  const holdKeys = useRef(new Map<string, string>());

  const bookable = (doctors.data ?? []).filter((d) => d.isBookable);
  const departmentDoctors = departmentId
    ? bookable.filter((d) => d.departmentId === departmentId)
    : bookable;
  const to = addDays(from, WINDOW_DAYS - 1);
  const availability = useAvailability(
    scope,
    doctorId ? { doctorId, from, to } : departmentId ? { departmentId, from, to } : null,
  );

  const placeHold = async () => {
    if (!slot || !patient) return;
    setHoldError(null);
    const slotKey = `${patient.id}|${slot.doctorId}|${slot.startsAt}`;
    const key = holdKeys.current.get(slotKey) ?? crypto.randomUUID();
    holdKeys.current.set(slotKey, key);
    try {
      setHold(
        await createHold.mutateAsync({
          input: {
            doctorId: slot.doctorId,
            startsAt: slot.startsAt,
            patientId: patient.id,
            channel: 'RECEPTION',
          },
          idempotencyKey: key,
        }),
      );
    } catch (error) {
      setHoldError(error);
      if (error instanceof ApiError && error.code === 'SLOT_UNAVAILABLE') {
        setSlot(null);
        void availability.refetch();
      }
    }
  };

  const changeSlot = () => {
    if (hold) releaseHold.mutate(hold.id);
    setHold(null);
    setSlot(null);
    confirmHold.reset();
  };

  const reset = () => {
    setPatient(null);
    setSlot(null);
    setHold(null);
    setBooked(null);
    confirmHold.reset();
  };

  if (booked) {
    return (
      <Card>
        <CardBody className="flex flex-col items-start gap-3">
          <div role="status" aria-live="polite" className="flex flex-col gap-2">
            <CheckCircle2 aria-hidden="true" className="size-8 text-success" />
            <h2 className="font-display text-lg font-semibold">{t('bookedTitle')}</h2>
            <p>
              {t('bookedSummary', {
                patient: booked.patientName ?? booked.patientEmail ?? booked.patientPhone ?? '',
                doctor: booked.doctorName,
                when: formatDateTime(booked.startsAt, locale, timeZone),
              })}
            </p>
            <div>
              <StatusBadge status={booked.status} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={reset}>{t('bookAnother')}</Button>
            <Link href="/dashboard/reception" className={buttonClasses('secondary')}>
              {t('toBoard')}
            </Link>
          </div>
        </CardBody>
      </Card>
    );
  }

  if (hold) {
    return (
      <ConfirmBookingCard
        hold={hold}
        timeZone={timeZone}
        confirming={confirmHold.isPending}
        error={confirmHold.error}
        onConfirm={() =>
          confirmHold.mutate(hold.id, {
            onSuccess: (appointment) => {
              setHold(null);
              setBooked(appointment);
            },
          })
        }
        onChange={changeSlot}
      />
    );
  }

  const doctorName = (id: string) => bookable.find((d) => d.id === id)?.fullName ?? '';

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title={t('patientStep')}
          actions={
            patient && (
              <Button variant="ghost" size="sm" onClick={() => setPatient(null)}>
                {t('changePatient')}
              </Button>
            )
          }
        />
        <CardBody>
          {patient ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm">
                <span className="font-medium">{patient.fullName ?? t('noName')}</span>{' '}
                <span className="text-ink-muted tabular-nums">
                  {patient.email ?? patient.phone}
                </span>
              </p>
              {!patient.email && <Alert tone="info">{t('noEmailWarning')}</Alert>}
            </div>
          ) : (
            <PatientPicker onPick={setPatient} />
          )}
        </CardBody>
      </Card>

      {patient && (
        <Card>
          <CardHeader title={t('slotStep')} description={t('timesIn', { zone: timeZone })} />
          <CardBody className="flex flex-col gap-5">
            {departments.isError || doctors.isError ? (
              <ErrorState error={departments.error ?? doctors.error} />
            ) : !departments.data || !doctors.data ? (
              <LoadingState />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="book-department" className="text-sm font-medium">
                    {t('department')}
                  </label>
                  <Select
                    id="book-department"
                    value={departmentId}
                    onChange={(event) => {
                      setDepartmentId(event.target.value);
                      setDoctorId(ANY);
                      setSlot(null);
                    }}
                  >
                    <option value="">{t('allDepartments')}</option>
                    {departments.data.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="book-doctor" className="text-sm font-medium">
                    {t('doctor')}
                  </label>
                  <Select
                    id="book-doctor"
                    value={doctorId}
                    onChange={(event) => {
                      setDoctorId(event.target.value);
                      setSlot(null);
                    }}
                  >
                    <option value={ANY} disabled={!departmentId}>
                      {departmentId ? t('anyDoctor') : t('chooseDoctor')}
                    </option>
                    {departmentDoctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.fullName} · {d.title}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            )}

            {!doctorId && !departmentId ? (
              <p className="text-sm text-ink-muted">{t('pickDoctorFirst')}</p>
            ) : availability.isPending ? (
              <LoadingState />
            ) : availability.isError ? (
              <ErrorState error={availability.error} onRetry={() => void availability.refetch()} />
            ) : (
              <SlotPicker
                slots={availability.data.slots}
                timeZone={timeZone}
                from={from}
                days={WINDOW_DAYS}
                selected={slot}
                onSelect={setSlot}
                {...(!doctorId && { doctorLabel: doctorName })}
              />
            )}

            {holdError ? (
              <Alert tone="danger">
                {holdError instanceof ApiError && holdError.code === 'SLOT_UNAVAILABLE'
                  ? t('slotTaken')
                  : errorMessage(holdError)}
              </Alert>
            ) : null}
            <div>
              <Button
                disabled={!slot}
                loading={createHold.isPending}
                onClick={() => void placeHold()}
              >
                {t('hold')}
              </Button>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
