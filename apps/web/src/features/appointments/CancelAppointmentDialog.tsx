'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { AppointmentDto } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { Textarea } from '@/components/ui/Input';

import { AppointmentSummary } from './AppointmentSummary';

interface CancelAppointmentDialogProps {
  appointment: AppointmentDto;
  timeZone: string;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onConfirm: (reason: string | undefined) => void;
}

/** "Are you sure?" for cancelling, with an optional reason. Rendered only while open. */
export function CancelAppointmentDialog({
  appointment,
  timeZone,
  pending,
  error,
  onClose,
  onConfirm,
}: CancelAppointmentDialogProps) {
  const t = useTranslations('appointments.cancel');
  const errorMessage = useErrorMessage();
  const [reason, setReason] = useState('');

  return (
    <Dialog open onClose={onClose} title={t('title')} description={t('description')}>
      <div className="flex flex-col gap-4">
        <AppointmentSummary appointment={appointment} timeZone={timeZone} />
        <Field id="cancel-reason" label={t('reason')} hint={t('reasonHint')}>
          <Textarea
            maxLength={300}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <Button
            variant="danger"
            loading={pending}
            onClick={() => onConfirm(reason.trim() || undefined)}
          >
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
