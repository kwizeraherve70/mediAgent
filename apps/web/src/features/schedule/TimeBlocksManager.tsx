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
import { formatDateTime } from '@/lib/format';
import { localInputToUtcIso } from '@/lib/time';

import { useCreateTimeBlock, useDeleteTimeBlock, useTimeBlocks } from './api';

export function TimeBlocksManager({ doctorId, timeZone }: { doctorId: string; timeZone: string }) {
  const t = useTranslations('admin.timeBlocks');
  const tc = useTranslations('common.actions');
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const blocks = useTimeBlocks(doctorId);
  const create = useCreateTimeBlock(doctorId);
  const remove = useDeleteTimeBlock(doctorId);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState('');
  const [orderError, setOrderError] = useState(false);

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!start || !end) return;
    const startsAt = localInputToUtcIso(start, timeZone);
    const endsAt = localInputToUtcIso(end, timeZone);
    if (startsAt >= endsAt) return setOrderError(true);
    setOrderError(false);
    create.mutate(
      { startsAt, endsAt, reason: reason.trim() || null },
      {
        onSuccess: () => {
          setStart('');
          setEnd('');
          setReason('');
        },
      },
    );
  };

  return (
    <Card>
      <CardHeader title={t('title')} description={t('description')} />
      <CardBody className="flex flex-col gap-4">
        <form
          onSubmit={onSubmit}
          noValidate
          className="grid gap-4 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end"
        >
          <Field id="block-start" label={t('start')} required>
            <Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field id="block-end" label={t('end')} required>
            <Input
              type="datetime-local"
              value={end}
              min={start || undefined}
              onChange={(e) => setEnd(e.target.value)}
            />
          </Field>
          <Field id="block-reason" label={t('reason')}>
            <Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Button type="submit" loading={create.isPending} disabled={!start || !end}>
            {t('add')}
          </Button>
        </form>
        <p className="text-sm text-ink-muted">{t('timezoneNote', { timezone: timeZone })}</p>
        {orderError && <Alert tone="danger">{t('orderError')}</Alert>}
        {create.isError && <Alert tone="danger">{errorMessage(create.error)}</Alert>}

        {blocks.isPending ? (
          <LoadingState />
        ) : blocks.isError ? (
          <ErrorState error={blocks.error} onRetry={() => void blocks.refetch()} />
        ) : blocks.data.length === 0 ? (
          <EmptyState>{t('empty')}</EmptyState>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {blocks.data.map((block) => (
              <li key={block.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div>
                  <p className="font-medium tabular-nums">
                    {formatDateTime(block.startsAt, locale, timeZone)} –{' '}
                    {formatDateTime(block.endsAt, locale, timeZone)}
                  </p>
                  {block.reason && <p className="text-sm text-ink-muted">{block.reason}</p>}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(block.id)}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  <span className="sr-only">{tc('delete')}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
