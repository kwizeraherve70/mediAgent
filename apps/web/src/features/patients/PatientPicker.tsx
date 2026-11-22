'use client';

import { Search, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { PatientDto } from '@mediagent/shared';

import { ErrorState, LoadingState } from '@/components/common/States';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

import { usePatients } from './api';
import { PatientForm } from './PatientForm';
import { useDebouncedValue } from './useDebouncedValue';

/** Find a patient by name or phone, or register them on the spot (phone and walk-in bookings). */
export function PatientPicker({ onPick }: { onPick: (patient: PatientDto) => void }) {
  const t = useTranslations('patients');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const q = useDebouncedValue(query.trim());
  const list = usePatients(q);

  if (creating) {
    return (
      <div className="flex flex-col gap-4">
        <PatientForm
          onSaved={onPick}
          onExists={(phone) => {
            setCreating(false);
            setQuery(phone);
          }}
        />
        <div>
          <Button variant="ghost" size="sm" onClick={() => setCreating(false)}>
            {t('backToSearch')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <div className="relative min-w-56 flex-1">
          <label htmlFor="picker-search" className="sr-only">
            {t('search')}
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted"
          />
          <Input
            id="picker-search"
            type="search"
            autoFocus
            placeholder={t('searchPlaceholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="pl-9"
          />
        </div>
        <Button variant="secondary" onClick={() => setCreating(true)}>
          <UserPlus aria-hidden="true" className="size-4" />
          {t('new')}
        </Button>
      </div>
      {list.isPending ? (
        <LoadingState />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <p className="py-4 text-sm text-ink-muted">{q ? t('noMatches') : t('empty')}</p>
      ) : (
        <ul
          className="flex flex-col divide-y divide-line rounded-lg border border-line"
          aria-live="polite"
        >
          {list.data.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onPick(p)}
                className="flex min-h-11 w-full items-center justify-between gap-4 px-4 py-2 text-left text-sm hover:bg-brand-50"
              >
                <span className="font-medium">{p.fullName ?? t('noName')}</span>
                <span className="text-ink-muted tabular-nums">
                  {p.phone}
                  {p.hospitalPatientId && ` · ${p.hospitalPatientId}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
