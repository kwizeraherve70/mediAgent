'use client';

import { RotateCw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { NOTIFICATION_STATUSES, type NotificationDto } from '@mediagent/shared';

import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Input';
import { Table, Td, Th } from '@/components/ui/Table';
import { formatDateTime } from '@/lib/format';

import { useNotifications, useRetryNotification } from './api';
import { NotificationStatusBadge } from './NotificationStatusBadge';

const FILTERS = ['all', ...NOTIFICATION_STATUSES] as const;
type Filter = (typeof FILTERS)[number];

export interface NotificationsLogProps {
  timeZone: string;
}

/**
 * What was sent to patients, what is scheduled (reminders), and what failed. Reception can send a
 * failed message again once the cause is fixed (email server back up, address corrected).
 */
export function NotificationsLog({ timeZone }: NotificationsLogProps) {
  const t = useTranslations('notifications');
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const [filter, setFilter] = useState<Filter>('all');
  const list = useNotifications(filter === 'all' ? undefined : filter);
  const retry = useRetryNotification();
  const when = (iso: string) => formatDateTime(iso, locale, timeZone);

  const deliveryLine = (n: NotificationDto) => {
    if (n.status === 'SENT' && n.sentAt) return t('sentAt', { when: when(n.sentAt) });
    if (n.status === 'QUEUED') return t('scheduledFor', { when: when(n.scheduledFor) });
    return null;
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="notification-filter" className="text-sm font-medium">
            {t('filter')}
          </label>
          <Select
            id="notification-filter"
            value={filter}
            onChange={(event) => setFilter(event.target.value as Filter)}
            className="w-48"
          >
            {FILTERS.map((f) => (
              <option key={f} value={f}>
                {f === 'all' ? t('all') : t(`status.${f}`)}
              </option>
            ))}
          </Select>
        </div>
        <p className="text-sm text-ink-muted">{t('timesIn', { zone: timeZone })}</p>
      </div>

      {retry.isError && <Alert tone="danger">{errorMessage(retry.error)}</Alert>}
      {retry.isSuccess && <Alert tone="success">{t('retried')}</Alert>}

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
          <EmptyState>{filter === 'all' ? t('empty') : t('emptyFiltered')}</EmptyState>
        ) : (
          <Table>
            <caption className="sr-only">{t('caption')}</caption>
            <thead>
              <tr>
                <Th>{t('columns.patient')}</Th>
                <Th>{t('columns.message')}</Th>
                <Th className="hidden lg:table-cell">{t('columns.appointment')}</Th>
                <Th className="hidden md:table-cell">{t('columns.sentTo')}</Th>
                <Th>{t('columns.status')}</Th>
                <Th>
                  <span className="sr-only">{t('columns.actions')}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((n) => (
                <tr key={n.id}>
                  <Td className="font-medium">{n.patientName ?? t('noName')}</Td>
                  <Td>
                    <div>{t(`kind.${n.kind}`)}</div>
                    {deliveryLine(n) && (
                      <div className="text-xs text-ink-muted tabular-nums">{deliveryLine(n)}</div>
                    )}
                  </Td>
                  <Td className="hidden tabular-nums lg:table-cell">
                    {when(n.appointmentStartsAt)}
                  </Td>
                  <Td className="hidden md:table-cell">
                    {n.recipient ? (
                      <span className="break-all">
                        {n.recipient}
                        {n.channel === 'WHATSAPP' && (
                          <span className="ml-1 text-xs text-ink-muted">· WhatsApp</span>
                        )}
                      </span>
                    ) : (
                      '—'
                    )}
                  </Td>
                  <Td>
                    <div className="flex flex-col items-start gap-1">
                      <NotificationStatusBadge status={n.status} reason={n.lastError} />
                      {n.attempts > 1 && (
                        <span className="text-xs text-ink-muted">
                          {t('attempts', { count: n.attempts })}
                        </span>
                      )}
                      {n.status === 'FAILED' && n.lastError && (
                        <span className="max-w-64 text-xs break-words text-danger">
                          {n.lastError}
                        </span>
                      )}
                    </div>
                  </Td>
                  <Td>
                    {n.status === 'FAILED' && (
                      <div className="flex justify-end">
                        <Button
                          variant="ghost"
                          size="sm"
                          loading={retry.isPending && retry.variables === n.id}
                          disabled={retry.isPending}
                          onClick={() => retry.mutate(n.id)}
                          className="whitespace-nowrap"
                        >
                          <RotateCw aria-hidden="true" className="size-4" />
                          {t('retry')}
                          <span className="sr-only">
                            : {t(`kind.${n.kind}`)}, {n.patientName ?? t('noName')}
                          </span>
                        </Button>
                      </div>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
