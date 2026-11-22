'use client';

import { CheckCircle2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import type { AppointmentDto } from '@mediagent/shared';

import { StatusBadge } from '@/components/common/StatusBadge';
import { Button, buttonClasses } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { usePatientSession } from '@/features/patient-session/PatientSessionProvider';
import { Link } from '@/i18n/navigation';
import { formatDateTime } from '@/lib/format';

interface BookingSuccessProps {
  appointment: AppointmentDto;
  timeZone: string;
  onBookAnother: () => void;
}

export function BookingSuccess({ appointment, timeZone, onBookAnother }: BookingSuccessProps) {
  const t = useTranslations('booking');
  const locale = useLocale();
  const { hospital } = usePatientSession();
  const pending = appointment.status === 'PENDING';

  return (
    <Card>
      <CardBody className="flex flex-col items-start gap-4">
        <div role="status" aria-live="polite" className="flex flex-col gap-3">
          <CheckCircle2 aria-hidden="true" className="size-10 text-success" />
          <h2 className="font-display text-xl font-semibold">
            {pending ? t('requestedTitle') : t('bookedTitle')}
          </h2>
          <p className="text-base">
            {t('bookedSummary', {
              doctor: appointment.doctorName,
              when: formatDateTime(appointment.startsAt, locale, timeZone),
            })}
          </p>
          <div>
            <StatusBadge status={appointment.status} />
          </div>
          <p className="text-sm text-ink-muted">{pending ? t('pendingHelp') : t('bookedHelp')}</p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:flex-row">
          <Link
            href={`/h/${hospital.slug}/appointments`}
            className={buttonClasses('primary', 'lg')}
          >
            {t('viewAppointments')}
          </Link>
          <Button variant="secondary" size="lg" onClick={onBookAnother}>
            {t('bookAnother')}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}
