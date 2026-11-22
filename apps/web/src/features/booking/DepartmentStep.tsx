'use client';

import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { DirectoryDepartmentDto, DirectoryDoctorDto } from '@mediagent/shared';

import { EmptyState } from '@/components/common/States';

/** Pseudo-department for bookable doctors who aren't assigned to one. */
export const OTHER_DEPARTMENT = '__other__';

interface DepartmentStepProps {
  departments: DirectoryDepartmentDto[];
  doctors: DirectoryDoctorDto[];
  onSelect: (departmentId: string) => void;
}

export function DepartmentStep({ departments, doctors, onSelect }: DepartmentStepProps) {
  const t = useTranslations('booking');
  const countIn = (id: string | null) => doctors.filter((d) => d.departmentId === id).length;
  const options = [
    ...departments
      .map((d) => ({ id: d.id, name: d.name, description: d.description, count: countIn(d.id) }))
      .filter((d) => d.count > 0),
    ...(countIn(null) > 0
      ? [{ id: OTHER_DEPARTMENT, name: t('otherDoctors'), description: null, count: countIn(null) }]
      : []),
  ];

  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-display text-lg font-semibold sm:text-xl">{t('chooseDepartment')}</h2>
      {options.length === 0 ? (
        <EmptyState>{t('noDoctors')}</EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {options.map((option) => (
            <li key={option.id}>
              <button
                type="button"
                onClick={() => onSelect(option.id)}
                className="flex min-h-16 w-full items-center justify-between gap-4 rounded-xl border border-line bg-surface px-4 py-3 text-left hover:border-brand-700 hover:bg-brand-50"
              >
                <span>
                  <span className="block text-base font-semibold text-ink">{option.name}</span>
                  {option.description && (
                    <span className="mt-0.5 block text-sm text-ink-muted">
                      {option.description}
                    </span>
                  )}
                  <span className="mt-0.5 block text-sm text-ink-muted">
                    {t('doctorCount', { count: option.count })}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-ink-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
