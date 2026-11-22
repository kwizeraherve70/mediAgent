'use client';

import { useTranslations } from 'next-intl';

import { usePatientSession } from '@/features/patient-session/PatientSessionProvider';

import { BookingFlow } from './BookingFlow';

export function BookingPage() {
  const t = useTranslations('booking');
  const { hospital } = usePatientSession();
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl font-bold sm:text-3xl">{t('title')}</h1>
      <p className="-mt-2 text-base text-ink-muted">{t('subtitle', { hospital: hospital.name })}</p>
      <BookingFlow />
    </div>
  );
}
