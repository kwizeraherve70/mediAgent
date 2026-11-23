'use client';

import { CalendarClock, Stethoscope, User } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import type { AppointmentDto } from '@mediagent/shared';

import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { formatDateTime, formatTime } from '@/lib/format';

import { useErrorMessage } from './useErrorMessage';
import { useSecondsLeft } from './useSecondsLeft';

interface ConfirmBookingCardProps {
  hold: AppointmentDto;
  timeZone: string;
  confirming: boolean;
  error: unknown;
  onConfirm: () => void;
  onChange: () => void;
}

/** The summary shown before the final "Confirm" press, with the hold's countdown. */
export function ConfirmBookingCard({
  hold,
  timeZone,
  confirming,
  error,
  onConfirm,
  onChange,
}: ConfirmBookingCardProps) {
  const t = useTranslations('confirmBooking');
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const secondsLeft = useSecondsLeft(hold.holdExpiresAt);
  const expired = hold.holdExpiresAt !== null && secondsLeft === 0;
  const minutes = Math.floor(secondsLeft / 60);
  const seconds = String(secondsLeft % 60).padStart(2, '0');

  return (
    <Card>
      <CardBody className="flex flex-col gap-4">
        <h2 className="font-display text-lg font-semibold">{t('title')}</h2>
        <dl className="flex flex-col gap-3 text-base">
          <div className="flex gap-3">
            <CalendarClock aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand-700" />
            <div>
              <dt className="sr-only">{t('when')}</dt>
              <dd className="font-medium">
                {formatDateTime(hold.startsAt, locale, timeZone)} –{' '}
                {formatTime(hold.endsAt, locale, timeZone)}
              </dd>
            </div>
          </div>
          <div className="flex gap-3">
            <Stethoscope aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand-700" />
            <div>
              <dt className="sr-only">{t('doctor')}</dt>
              <dd>
                {hold.doctorName}
                {hold.departmentName && (
                  <span className="text-ink-muted"> · {hold.departmentName}</span>
                )}
              </dd>
            </div>
          </div>
          <div className="flex gap-3">
            <User aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand-700" />
            <div>
              <dt className="sr-only">{t('patient')}</dt>
              <dd>
                {hold.patientName ?? t('noName')}{' '}
                <span className="text-ink-muted tabular-nums">
                  {hold.patientEmail ?? hold.patientPhone}
                </span>
              </dd>
            </div>
          </div>
        </dl>

        {hold.doctorRequiresApproval && <Alert tone="info">{t('needsApproval')}</Alert>}

        {expired ? (
          <Alert tone="danger">{t('expired')}</Alert>
        ) : (
          hold.holdExpiresAt && (
            <p className="text-sm text-ink-muted" aria-live="off">
              {t('heldFor', { time: `${minutes}:${seconds}` })}
            </p>
          )
        )}
        {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : null}

        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          {!expired && (
            <Button size="lg" onClick={onConfirm} loading={confirming}>
              {t('confirm')}
            </Button>
          )}
          <Button variant="secondary" size="lg" onClick={onChange} disabled={confirming}>
            {expired ? t('pickAgain') : t('change')}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}
