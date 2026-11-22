'use client';

import { Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { formatCalendarDate } from '@/lib/format';

import { useCreateHoliday, useDeleteHoliday, useHolidays } from './api';

export function HolidaysManager() {
  const t = useTranslations('admin.holidays');
  const tc = useTranslations('common.actions');
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const holidays = useHolidays();
  const create = useCreateHoliday();
  const remove = useDeleteHoliday();
  const [date, setDate] = useState('');
  const [name, setName] = useState('');

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!date || !name.trim()) return;
    create.mutate(
      { date, name: name.trim() },
      {
        onSuccess: () => {
          setDate('');
          setName('');
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader title={t('add')} />
        <CardBody>
          <form
            onSubmit={onSubmit}
            noValidate
            className="grid gap-4 sm:grid-cols-[12rem_1fr_auto] sm:items-end"
          >
            <Field id="holiday-date" label={t('date')} required>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field id="holiday-name" label={t('name')} required>
              <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Button type="submit" loading={create.isPending} disabled={!date || !name.trim()}>
              {tc('add')}
            </Button>
          </form>
          {create.isError && (
            <div className="mt-3">
              <Alert tone="danger">{errorMessage(create.error)}</Alert>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        {holidays.isPending ? (
          <CardBody>
            <LoadingState />
          </CardBody>
        ) : holidays.isError ? (
          <CardBody>
            <ErrorState error={holidays.error} onRetry={() => void holidays.refetch()} />
          </CardBody>
        ) : holidays.data.length === 0 ? (
          <EmptyState>{t('empty')}</EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {holidays.data.map((holiday) => (
              <li
                key={holiday.id}
                className="flex items-center justify-between gap-4 px-4 py-3 sm:px-6"
              >
                <div>
                  <p className="font-medium">{holiday.name}</p>
                  <p className="text-sm text-ink-muted">
                    {formatCalendarDate(holiday.date, locale)}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => remove.mutate(holiday.id)}
                  disabled={remove.isPending}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  <span className="sr-only sm:not-sr-only">{tc('delete')}</span>
                  <span className="sr-only">: {holiday.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
