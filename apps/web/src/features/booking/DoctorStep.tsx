'use client';

import { ChevronRight, Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { DirectoryDoctorDto } from '@mediagent/shared';

/** Choose "first available" to see every doctor's slots in the department together. */
export const ANY_DOCTOR = '__any__';

interface DoctorStepProps {
  doctors: DirectoryDoctorDto[];
  allowAny: boolean;
  onSelect: (doctorId: string) => void;
}

const optionClass =
  'flex min-h-16 w-full items-center justify-between gap-4 rounded-xl border border-line bg-surface px-4 py-3 text-left hover:border-brand-700 hover:bg-brand-50';

export function DoctorStep({ doctors, allowAny, onSelect }: DoctorStepProps) {
  const t = useTranslations('booking');
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-display text-lg font-semibold sm:text-xl">{t('chooseDoctor')}</h2>
      <ul className="flex flex-col gap-3">
        {allowAny && doctors.length > 1 && (
          <li>
            <button type="button" onClick={() => onSelect(ANY_DOCTOR)} className={optionClass}>
              <span className="flex items-center gap-3">
                <Clock aria-hidden="true" className="size-5 shrink-0 text-brand-700" />
                <span>
                  <span className="block text-base font-semibold text-ink">{t('anyDoctor')}</span>
                  <span className="mt-0.5 block text-sm text-ink-muted">{t('anyDoctorHint')}</span>
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-ink-muted" />
            </button>
          </li>
        )}
        {doctors.map((doctor) => (
          <li key={doctor.id}>
            <button type="button" onClick={() => onSelect(doctor.id)} className={optionClass}>
              <span>
                <span className="block text-base font-semibold text-ink">{doctor.fullName}</span>
                <span className="mt-0.5 block text-sm text-ink-muted">
                  {doctor.title} · {t('slotLength', { minutes: doctor.slotMinutes })}
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-ink-muted" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
