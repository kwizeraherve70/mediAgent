'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { AppointmentDto, SlotDto } from '@mediagent/shared';

import { SlotPicker } from '@/components/common/SlotPicker';
import { ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

import type { AvailabilityDto } from './api';
import { AppointmentSummary } from './AppointmentSummary';

export const RESCHEDULE_WINDOW_DAYS = 14;

interface RescheduleDialogProps {
  appointment: AppointmentDto;
  timeZone: string;
  /** First local date of the availability window the parent fetched. */
  from: string;
  availability: UseQueryResult<AvailabilityDto>;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onConfirm: (slot: SlotDto) => void;
}

/** Pick a new time with the same doctor. The move is atomic on the API side. */
export function RescheduleDialog({
  appointment,
  timeZone,
  from,
  availability,
  pending,
  error,
  onClose,
  onConfirm,
}: RescheduleDialogProps) {
  const t = useTranslations('appointments.reschedule');
  const errorMessage = useErrorMessage();
  const [slot, setSlot] = useState<SlotDto | null>(null);

  return (
    <Dialog open onClose={onClose} title={t('title')} description={t('description')}>
      <div className="flex flex-col gap-4">
        <AppointmentSummary appointment={appointment} timeZone={timeZone} />
        {availability.isPending ? (
          <LoadingState />
        ) : availability.isError ? (
          <ErrorState error={availability.error} onRetry={() => void availability.refetch()} />
        ) : (
          <SlotPicker
            slots={availability.data.slots}
            timeZone={timeZone}
            from={from}
            days={RESCHEDULE_WINDOW_DAYS}
            selected={slot}
            onSelect={setSlot}
          />
        )}
        {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <Button disabled={!slot} loading={pending} onClick={() => slot && onConfirm(slot)}>
            {t('confirm')}
          </Button>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('keep')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
