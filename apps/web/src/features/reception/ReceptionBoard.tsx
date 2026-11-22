'use client';

import { CalendarPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { buttonClasses } from '@/components/ui/Button';
import { AppointmentsBoard } from '@/features/appointments/AppointmentsBoard';
import { Link } from '@/i18n/navigation';

import { DeskPage } from './DeskPage';

export function ReceptionBoard() {
  const t = useTranslations('reception.board');
  return (
    <DeskPage
      section="board"
      actions={
        <Link href="/dashboard/reception/book" className={buttonClasses('primary')}>
          <CalendarPlus aria-hidden="true" className="size-4" />
          {t('newBooking')}
        </Link>
      }
    >
      {(timeZone) => <AppointmentsBoard timeZone={timeZone} showDoctor />}
    </DeskPage>
  );
}
