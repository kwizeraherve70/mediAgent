'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { AppointmentDto } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useNow } from '@/components/common/useNow';
import { Button } from '@/components/ui/Button';
import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { addDays, localDateOf } from '@/lib/time';

import {
  useAvailability,
  useCancelAppointment,
  useRescheduleAppointment,
  useUpdateAppointmentStatus,
} from './api';
import { CancelAppointmentDialog } from './CancelAppointmentDialog';
import { RESCHEDULE_WINDOW_DAYS, RescheduleDialog } from './RescheduleDialog';

interface AppointmentActionsProps {
  appointment: AppointmentDto;
  timeZone: string;
}

/**
 * Staff actions for one appointment, offered by status and time:
 * PENDING → approve / decline; started CONFIRMED → attended / no-show; active → reschedule, cancel.
 * The API enforces the same rules (state machine, doctor scoping).
 */
export function AppointmentActions({ appointment, timeZone }: AppointmentActionsProps) {
  const t = useTranslations('appointments.actions');
  const errorMessage = useErrorMessage();
  const scope = useHospitalApi();
  const status = useUpdateAppointmentStatus(scope);
  const [dialog, setDialog] = useState<'cancel' | 'reschedule' | null>(null);

  const now = useNow();
  const started = new Date(appointment.startsAt).getTime() <= now;
  const active = appointment.status === 'PENDING' || appointment.status === 'CONFIRMED';
  const who = appointment.patientName ?? appointment.patientEmail ?? appointment.patientPhone ?? '';
  const setStatus = (next: 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW') =>
    status.mutate({ id: appointment.id, input: { status: next } });
  const pendingTarget = status.isPending ? status.variables.input.status : null;

  if (!active) return null;

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-1">
        {appointment.status === 'PENDING' && (
          <>
            <Button
              size="sm"
              loading={pendingTarget === 'CONFIRMED'}
              onClick={() => setStatus('CONFIRMED')}
            >
              {t('approve')}
              <span className="sr-only">: {who}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={pendingTarget === 'CANCELLED'}
              onClick={() => setStatus('CANCELLED')}
            >
              {t('decline')}
              <span className="sr-only">: {who}</span>
            </Button>
          </>
        )}
        {appointment.status === 'CONFIRMED' && started && (
          <>
            <Button
              size="sm"
              loading={pendingTarget === 'COMPLETED'}
              onClick={() => setStatus('COMPLETED')}
            >
              {t('attended')}
              <span className="sr-only">: {who}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={pendingTarget === 'NO_SHOW'}
              onClick={() => setStatus('NO_SHOW')}
            >
              {t('noShow')}
              <span className="sr-only">: {who}</span>
            </Button>
          </>
        )}
        {!started && (
          <Button variant="ghost" size="sm" onClick={() => setDialog('reschedule')}>
            {t('reschedule')}
            <span className="sr-only">: {who}</span>
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => setDialog('cancel')}>
          {t('cancel')}
          <span className="sr-only">: {who}</span>
        </Button>
      </div>
      {status.isError && (
        <p role="alert" className="text-xs text-danger">
          {errorMessage(status.error)}
        </p>
      )}

      {dialog === 'cancel' && (
        <StaffCancel appointment={appointment} timeZone={timeZone} onDone={() => setDialog(null)} />
      )}
      {dialog === 'reschedule' && (
        <StaffReschedule
          appointment={appointment}
          timeZone={timeZone}
          onDone={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function StaffCancel({
  appointment,
  timeZone,
  onDone,
}: AppointmentActionsProps & { onDone: () => void }) {
  const scope = useHospitalApi();
  const cancel = useCancelAppointment(scope);
  return (
    <CancelAppointmentDialog
      appointment={appointment}
      timeZone={timeZone}
      pending={cancel.isPending}
      error={cancel.error}
      onClose={onDone}
      onConfirm={(reason) =>
        cancel.mutate({ id: appointment.id, ...(reason && { reason }) }, { onSuccess: onDone })
      }
    />
  );
}

function StaffReschedule({
  appointment,
  timeZone,
  onDone,
}: AppointmentActionsProps & { onDone: () => void }) {
  const scope = useHospitalApi();
  const [from] = useState(() => localDateOf(new Date(), timeZone));
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const availability = useAvailability(scope, {
    doctorId: appointment.doctorId,
    from,
    to: addDays(from, RESCHEDULE_WINDOW_DAYS - 1),
  });
  const reschedule = useRescheduleAppointment(scope);
  return (
    <RescheduleDialog
      appointment={appointment}
      timeZone={timeZone}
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
