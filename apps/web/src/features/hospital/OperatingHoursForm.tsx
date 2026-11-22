'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { minutesToTime, timeToMinutes, type OperatingHoursDto } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Checkbox, Input } from '@/components/ui/Input';

import { useSaveOperatingHours } from './api';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
type Weekday = (typeof WEEKDAYS)[number];
interface DayState {
  open: boolean;
  from: string;
  to: string;
}

export function OperatingHoursForm({ hours }: { hours: OperatingHoursDto }) {
  const t = useTranslations('admin.hospital');
  const tc = useTranslations('common.actions');
  const tw = useTranslations('weekdays');
  const ts = useTranslations('admin.schedule.errors');
  const errorMessage = useErrorMessage();
  const save = useSaveOperatingHours();

  const [days, setDays] = useState<Record<Weekday, DayState>>(() => {
    const initial = {} as Record<Weekday, DayState>;
    for (const weekday of WEEKDAYS) {
      const row = hours.days.find((d) => d.weekday === weekday);
      initial[weekday] = row
        ? { open: true, from: minutesToTime(row.openMinute), to: minutesToTime(row.closeMinute) }
        : { open: false, from: '08:00', to: '17:00' };
    }
    return initial;
  });
  const [invalidDays, setInvalidDays] = useState<Weekday[]>([]);

  const update = (weekday: Weekday, patch: Partial<DayState>) =>
    setDays((current) => ({ ...current, [weekday]: { ...current[weekday], ...patch } }));

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const invalid: Weekday[] = [];
    const payload = WEEKDAYS.filter((w) => days[w].open).map((weekday) => {
      const openMinute = timeToMinutes(days[weekday].from) ?? -1;
      const closeMinute = timeToMinutes(days[weekday].to) ?? -1;
      if (openMinute < 0 || closeMinute <= openMinute) invalid.push(weekday);
      return { weekday, openMinute, closeMinute };
    });
    setInvalidDays(invalid);
    if (invalid.length === 0) save.mutate({ days: payload });
  };

  return (
    <Card>
      <CardHeader title={t('hoursTitle')} description={t('hoursDescription')} />
      <CardBody>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          {WEEKDAYS.map((weekday) => (
            <fieldset key={weekday} className="grid items-center gap-3 sm:grid-cols-[12rem_1fr]">
              <legend className="sr-only">{tw(String(weekday) as `${Weekday}`)}</legend>
              <Checkbox
                id={`open-${weekday}`}
                label={tw(String(weekday) as `${Weekday}`)}
                checked={days[weekday].open}
                onChange={(e) => update(weekday, { open: e.target.checked })}
              />
              {days[weekday].open ? (
                <div className="flex items-center gap-2">
                  <Input
                    type="time"
                    aria-label={`${t('open')} — ${tw(String(weekday) as `${Weekday}`)}`}
                    value={days[weekday].from}
                    onChange={(e) => update(weekday, { from: e.target.value })}
                    className="w-32"
                    aria-invalid={invalidDays.includes(weekday) || undefined}
                  />
                  <span aria-hidden="true">–</span>
                  <Input
                    type="time"
                    aria-label={`${t('close')} — ${tw(String(weekday) as `${Weekday}`)}`}
                    value={days[weekday].to}
                    onChange={(e) => update(weekday, { to: e.target.value })}
                    className="w-32"
                    aria-invalid={invalidDays.includes(weekday) || undefined}
                  />
                </div>
              ) : (
                <span className="text-sm text-ink-muted">{t('closed')}</span>
              )}
            </fieldset>
          ))}
          {invalidDays.length > 0 && (
            <Alert tone="danger">
              {invalidDays.map((w) => (
                <span key={w} className="block">
                  {ts('order', { day: tw(String(w) as `${Weekday}`) })}
                </span>
              ))}
            </Alert>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="submit" loading={save.isPending} className="self-start">
              {tc('save')}
            </Button>
            {save.isSuccess && <Alert tone="success">{tc('saved')}</Alert>}
            {save.isError && <Alert tone="danger">{errorMessage(save.error)}</Alert>}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
