'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { AppointmentDto } from '@mediagent/shared';

import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { useNow } from '@/components/common/useNow';
import { Button, buttonClasses } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import {
  useAppointments,
  useCancelAppointment,
  useRescheduleAppointment,
} from '@/features/appointments/api';
import { AppointmentCard } from '@/features/appointments/AppointmentCard';
import { CancelAppointmentDialog } from '@/features/appointments/CancelAppointmentDialog';
import { RESCHEDULE_WINDOW_DAYS, RescheduleDialog } from '@/features/appointments/RescheduleDialog';
import { usePatientSession } from '@/features/patient-session/PatientSessionProvider';
import { PhoneSignIn } from '@/features/patient-session/PhoneSignIn';
import { Link } from '@/i18n/navigation';
import { addDays, localDateOf } from '@/lib/time';

import { usePublicAvailability } from './api';

const HISTORY_DAYS = 365;
const ACTIVE = new Set(['PENDING', 'CONFIRMED']);

/** A patient's upcoming and past appointments at this hospital, with cancel and reschedule. */
export function MyAppointments() {
  const t = useTranslations('myAppointments');
  const { state, hospital } = usePatientSession();

  if (state.status === 'loading') return <LoadingState />;
  if (state.status === 'anonymous') {
    return (
      <Card>
        <CardBody className="flex flex-col gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold">{t('signInTitle')}</h2>
            <p className="mt-1 text-base text-ink-muted">{t('signInDescription')}</p>
          </div>
          <PhoneSignIn />
        </CardBody>
      </Card>
    );
  }
  return <AppointmentLists slug={hospital.slug} />;
}

function AppointmentLists({ slug }: { slug: string }) {
  const t = useTranslations('myAppointments');
  const { scope, hospital } = usePatientSession();
  const [from] = useState(() => new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString());
  const list = useAppointments(scope, { from });
  const [cancelling, setCancelling] = useState<AppointmentDto | null>(null);
  const [moving, setMoving] = useState<AppointmentDto | null>(null);
  const now = useNow();

  if (list.isPending) return <LoadingState />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;

  const upcoming = list.data.filter(
    (a) => ACTIVE.has(a.status) && new Date(a.endsAt).getTime() > now,
  );
  const past = list.data
    .filter((a) => !upcoming.includes(a))
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt));

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3" aria-labelledby="upcoming-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="upcoming-heading" className="font-display text-lg font-semibold sm:text-xl">
            {t('upcoming')}
          </h2>
          <Link href={`/h/${slug}/book`} className={buttonClasses('primary', 'md')}>
            {t('bookNew')}
          </Link>
        </div>
        {upcoming.length === 0 ? (
          <EmptyState>{t('noUpcoming')}</EmptyState>
        ) : (
          upcoming.map((a) => (
            <AppointmentCard
              key={a.id}
              appointment={a}
              timeZone={hospital.timezone}
              actions={
                <>
                  <Button variant="secondary" size="md" onClick={() => setMoving(a)}>
                    {t('reschedule')}
                  </Button>
                  <Button variant="ghost" size="md" onClick={() => setCancelling(a)}>
                    {t('cancel')}
                  </Button>
                </>
              }
            />
          ))
        )}
      </section>

      {past.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="past-heading">
          <h2 id="past-heading" className="font-display text-lg font-semibold sm:text-xl">
            {t('past')}
          </h2>
          {past.map((a) => (
            <AppointmentCard key={a.id} appointment={a} timeZone={hospital.timezone} />
          ))}
        </section>
      )}

      {cancelling && <PatientCancel appointment={cancelling} onDone={() => setCancelling(null)} />}
      {moving && <PatientReschedule appointment={moving} onDone={() => setMoving(null)} />}
    </div>
  );
}

function PatientCancel({
  appointment,
  onDone,
}: {
  appointment: AppointmentDto;
  onDone: () => void;
}) {
  const { scope, hospital } = usePatientSession();
  const cancel = useCancelAppointment(scope);
  return (
    <CancelAppointmentDialog
      appointment={appointment}
      timeZone={hospital.timezone}
      pending={cancel.isPending}
      error={cancel.error}
      onClose={onDone}
      onConfirm={(reason) =>
        cancel.mutate({ id: appointment.id, ...(reason && { reason }) }, { onSuccess: onDone })
      }
    />
  );
}

function PatientReschedule({
  appointment,
  onDone,
}: {
  appointment: AppointmentDto;
  onDone: () => void;
}) {
  const { scope, hospital } = usePatientSession();
  const [from] = useState(() => localDateOf(new Date(), hospital.timezone));
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const availability = usePublicAvailability(hospital.slug, {
    doctorId: appointment.doctorId,
    from,
    to: addDays(from, RESCHEDULE_WINDOW_DAYS - 1),
  });
  const reschedule = useRescheduleAppointment(scope);
  return (
    <RescheduleDialog
      appointment={appointment}
      timeZone={hospital.timezone}
      from={from}
      availability={availability}
      pending={reschedule.isPending}
      error={reschedule.error}
      onClose={onDone}
      onConfirm={(slot) =>
        reschedule.mutate(
          { id: appointment.id, input: { startsAt: slot.startsAt }, idempotencyKey },
          { onSuccess: onDone },
        )
      }
    />
  );
}
