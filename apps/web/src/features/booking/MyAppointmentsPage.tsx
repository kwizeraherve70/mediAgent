'use client';

import { useTranslations } from 'next-intl';

import { MyAppointments } from './MyAppointments';

export function MyAppointmentsPage() {
  const t = useTranslations('myAppointments');
  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-display text-2xl font-bold sm:text-3xl">{t('title')}</h1>
      <MyAppointments />
    </div>
  );
}
