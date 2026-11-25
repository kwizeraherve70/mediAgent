'use client';

import { CalendarPlus, Search, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { PatientDto } from '@mediagent/shared';

import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { Badge } from '@/components/ui/Badge';
import { Button, buttonClasses } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Table, Td, Th } from '@/components/ui/Table';
import { Link } from '@/i18n/navigation';

import { usePatients } from './api';
import { PatientDataRights } from './PatientDataRights';
import { PatientForm } from './PatientForm';
import { useDebouncedValue } from './useDebouncedValue';

/** Reception's patient directory: search, register, correct details, start a booking. */
export function PatientsManager() {
  const t = useTranslations('patients');
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query.trim());
  const list = usePatients(q);
  const [editing, setEditing] = useState<PatientDto | 'new' | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-64 flex-1">
          <label htmlFor="patient-search" className="sr-only">
            {t('search')}
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted"
          />
          <Input
            id="patient-search"
            type="search"
            placeholder={t('searchPlaceholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="pl-9"
          />
        </div>
        <Button onClick={() => setEditing('new')}>
          <UserPlus aria-hidden="true" className="size-4" />
          {t('new')}
        </Button>
      </div>

      <Card>
        {list.isPending ? (
          <div className="px-6">
            <LoadingState />
          </div>
        ) : list.isError ? (
          <div className="px-6">
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          </div>
        ) : list.data.length === 0 ? (
          <EmptyState>{q ? t('noMatches') : t('empty')}</EmptyState>
        ) : (
          <Table>
            <caption className="sr-only">{q ? t('resultsFor', { q }) : t('recent')}</caption>
            <thead>
              <tr>
                <Th>{t('columns.name')}</Th>
                <Th>{t('columns.email')}</Th>
                <Th className="hidden md:table-cell">{t('columns.phone')}</Th>
                <Th className="hidden md:table-cell">{t('columns.patientId')}</Th>
                <Th>
                  <span className="sr-only">{t('columns.actions')}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((p) => (
                <tr key={p.id}>
                  <Td className="font-medium">
                    {p.erased ? <Badge>{t('erased')}</Badge> : (p.fullName ?? t('noName'))}
                  </Td>
                  <Td className="break-all">
                    {p.email ?? <span className="text-ink-muted">{t('noEmail')}</span>}
                  </Td>
                  <Td className="hidden tabular-nums md:table-cell">{p.phone ?? '—'}</Td>
                  <Td className="hidden md:table-cell">{p.hospitalPatientId ?? '—'}</Td>
                  <Td>
                    <div className="flex justify-end gap-1">
                      <Link
                        href={`/dashboard/reception/book?patientId=${p.id}`}
                        className={buttonClasses('ghost', 'sm')}
                      >
                        <CalendarPlus aria-hidden="true" className="size-4" />
                        {t('book')}
                        <span className="sr-only">: {p.fullName ?? p.email ?? p.phone}</span>
                      </Link>
                      <Button variant="ghost" size="sm" onClick={() => setEditing(p)}>
                        {t('edit')}
                        <span className="sr-only">: {p.fullName ?? p.email ?? p.phone}</span>
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? t('newTitle') : t('editTitle')}
      >
        {editing !== null && (
          <PatientForm
            {...(editing !== 'new' && { patient: editing })}
            onSaved={() => setEditing(null)}
            onExists={(phone) => {
              setEditing(null);
              setQuery(phone);
            }}
          />
        )}
        {editing !== null && editing !== 'new' && (
          <PatientDataRights patient={editing} onErased={() => setEditing(null)} />
        )}
      </Dialog>
    </div>
  );
}
