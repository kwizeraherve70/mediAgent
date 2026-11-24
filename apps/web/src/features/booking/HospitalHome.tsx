'use client';

import { CalendarPlus, ListChecks, MapPin, MessageCircle, Phone } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { usePatientSession } from '@/features/patient-session/PatientSessionProvider';
import { Link } from '@/i18n/navigation';

/** The hospital's landing page: who they are and the ways to book. */
export function HospitalHome() {
  const t = useTranslations('hospitalHome');
  const { hospital } = usePatientSession();
  const actionClass =
    'flex min-h-20 items-center gap-4 rounded-xl border border-line bg-surface px-4 py-4 hover:border-brand-700 hover:bg-brand-50';

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display text-2xl font-bold sm:text-3xl">{hospital.name}</h1>
        <ul className="mt-3 flex flex-col gap-1 text-base text-ink-muted">
          {hospital.address && (
            <li className="flex items-center gap-2">
              <MapPin aria-hidden="true" className="size-4 shrink-0" />
              {hospital.address}
            </li>
          )}
          {hospital.phone && (
            <li className="flex items-center gap-2">
              <Phone aria-hidden="true" className="size-4 shrink-0" />
              <a href={`tel:${hospital.phone}`} className="text-brand-700 underline">
                {hospital.phone}
              </a>
            </li>
          )}
        </ul>
      </div>

      <div className="flex flex-col gap-3">
        <Link href={`/h/${hospital.slug}/chat`} className={actionClass}>
          <MessageCircle aria-hidden="true" className="size-6 shrink-0 text-brand-700" />
          <span>
            <span className="block text-base font-semibold text-ink">{t('chat')}</span>
            <span className="block text-sm text-ink-muted">{t('chatHint')}</span>
          </span>
        </Link>
        <Link href={`/h/${hospital.slug}/book`} className={actionClass}>
          <CalendarPlus aria-hidden="true" className="size-6 shrink-0 text-brand-700" />
          <span>
            <span className="block text-base font-semibold text-ink">{t('book')}</span>
            <span className="block text-sm text-ink-muted">{t('bookHint')}</span>
          </span>
        </Link>
        <Link href={`/h/${hospital.slug}/appointments`} className={actionClass}>
          <ListChecks aria-hidden="true" className="size-6 shrink-0 text-brand-700" />
          <span>
            <span className="block text-base font-semibold text-ink">{t('myAppointments')}</span>
            <span className="block text-sm text-ink-muted">{t('myAppointmentsHint')}</span>
          </span>
        </Link>
      </div>

      <p className="rounded-lg border border-line bg-surface px-4 py-3 text-sm text-ink-muted">
        {t('emergency')}
      </p>
    </div>
  );
}
