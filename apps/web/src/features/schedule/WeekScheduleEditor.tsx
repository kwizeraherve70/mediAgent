'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  findOverlap,
  isWithin,
  minutesToTime,
  timeToMinutes,
  type WeeklyScheduleDto,
} from '@mediagent/shared';

import { ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

import { useSaveSchedule, useSchedule } from './api';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
type Weekday = (typeof WEEKDAYS)[number];
type Kind = 'hours' | 'breaks';
interface Range {
  key: number;
  from: string;
  to: string;
}
type Week = Record<Weekday, Record<Kind, Range[]>>;

let nextKey = 1;
const range = (from: string, to: string): Range => ({ key: nextKey++, from, to });

function toWeek(schedule: WeeklyScheduleDto): Week {
  const week = {} as Week;
  for (const weekday of WEEKDAYS) {
    week[weekday] = {
      hours: schedule.workingHours
        .filter((r) => r.weekday === weekday)
        .map((r) => range(minutesToTime(r.startMinute), minutesToTime(r.endMinute))),
      breaks: schedule.breaks
        .filter((r) => r.weekday === weekday)
        .map((r) => range(minutesToTime(r.startMinute), minutesToTime(r.endMinute))),
    };
  }
  return week;
}

export function WeekScheduleEditor({ doctorId }: { doctorId: string }) {
  const schedule = useSchedule(doctorId);
  if (schedule.isPending)
    return (
      <Card>
        <CardBody>
          <LoadingState />
        </CardBody>
      </Card>
    );
  if (schedule.isError) {
    return (
      <Card>
        <CardBody>
          <ErrorState error={schedule.error} onRetry={() => void schedule.refetch()} />
        </CardBody>
      </Card>
    );
  }
  return <Editor doctorId={doctorId} initial={schedule.data} />;
}

function Editor({ doctorId, initial }: { doctorId: string; initial: WeeklyScheduleDto }) {
  const t = useTranslations('admin.schedule');
  const tc = useTranslations('common.actions');
  const tw = useTranslations('weekdays');
  const errorMessage = useErrorMessage();
  const save = useSaveSchedule(doctorId);
  const [week, setWeek] = useState<Week>(() => toWeek(initial));
  const [problems, setProblems] = useState<string[]>([]);

  const day = (w: Weekday) => tw(String(w) as `${Weekday}`);
  const edit = (w: Weekday, kind: Kind, fn: (list: Range[]) => Range[]) =>
    setWeek((current) => ({ ...current, [w]: { ...current[w], [kind]: fn(current[w][kind]) } }));

  const onSave = () => {
    const workingHours: WeeklyScheduleDto['workingHours'] = [];
    const breaks: WeeklyScheduleDto['breaks'] = [];
    const found: string[] = [];

    for (const weekday of WEEKDAYS) {
      const convert = (list: Range[]) =>
        list.map((r) => ({
          weekday,
          startMinute: timeToMinutes(r.from) ?? -1,
          endMinute: timeToMinutes(r.to) ?? -1,
        }));
      const hours = convert(week[weekday].hours);
      const dayBreaks = convert(week[weekday].breaks);

      if ([...hours, ...dayBreaks].some((r) => r.startMinute < 0 || r.startMinute >= r.endMinute)) {
        found.push(t('errors.order', { day: day(weekday) }));
      } else if (findOverlap(hours) || findOverlap(dayBreaks)) {
        found.push(t('errors.overlap', { day: day(weekday) }));
      } else if (dayBreaks.some((b) => !isWithin(b, hours))) {
        found.push(t('errors.breakOutside', { day: day(weekday) }));
      }
      workingHours.push(...hours);
      breaks.push(...dayBreaks);
    }

    setProblems(found);
    if (found.length === 0) save.mutate({ workingHours, breaks });
  };

  return (
    <Card>
      <CardHeader title={t('title')} description={t('description')} />
      <CardBody className="flex flex-col gap-1">
        {WEEKDAYS.map((weekday) => {
          const { hours, breaks } = week[weekday];
          return (
            <fieldset
              key={weekday}
              className="grid gap-3 border-b border-line py-4 last:border-b-0 md:grid-cols-[10rem_1fr]"
            >
              <legend className="contents">
                <span className="font-medium">{day(weekday)}</span>
              </legend>
              <div className="flex flex-col gap-3">
                {hours.length === 0 ? (
                  <p className="text-sm text-ink-muted">{t('off')}</p>
                ) : (
                  <RangeList
                    label={t('hours')}
                    dayLabel={day(weekday)}
                    ranges={hours}
                    onChange={(list) => edit(weekday, 'hours', () => list)}
                  />
                )}
                {breaks.length > 0 && (
                  <RangeList
                    label={t('breaks')}
                    dayLabel={day(weekday)}
                    ranges={breaks}
                    onChange={(list) => edit(weekday, 'breaks', () => list)}
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      edit(weekday, 'hours', (list) => [
                        ...list,
                        hours.length ? range('14:00', '17:00') : range('08:00', '17:00'),
                      ])
                    }
                  >
                    <Plus aria-hidden="true" className="size-4" />
                    {t('addHours')}
                    <span className="sr-only"> — {day(weekday)}</span>
                  </Button>
                  {hours.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        edit(weekday, 'breaks', (list) => [...list, range('12:00', '13:00')])
                      }
                    >
                      <Plus aria-hidden="true" className="size-4" />
                      {t('addBreak')}
                      <span className="sr-only"> — {day(weekday)}</span>
                    </Button>
                  )}
                </div>
              </div>
            </fieldset>
          );
        })}

        {problems.length > 0 && (
          <Alert tone="danger">
            {problems.map((p) => (
              <span key={p} className="block">
                {p}
              </span>
            ))}
          </Alert>
        )}
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button onClick={onSave} loading={save.isPending} className="self-start">
            {tc('save')}
          </Button>
          <div aria-live="polite">
            {save.isSuccess && <Alert tone="success">{tc('saved')}</Alert>}
            {save.isError && <Alert tone="danger">{errorMessage(save.error)}</Alert>}
          </div>
        </div>
      </CardBody>
    </Card>
  );
}

function RangeList({
  label,
  dayLabel,
  ranges,
  onChange,
}: {
  label: string;
  dayLabel: string;
  ranges: Range[];
  onChange: (ranges: Range[]) => void;
}) {
  const t = useTranslations('admin.schedule');
  const tc = useTranslations('common.actions');
  const set = (key: number, patch: Partial<Range>) =>
    onChange(ranges.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium tracking-wide text-ink-muted uppercase">{label}</span>
      {ranges.map((r) => (
        <div key={r.key} className="flex flex-wrap items-center gap-2">
          <Input
            type="time"
            value={r.from}
            onChange={(e) => set(r.key, { from: e.target.value })}
            aria-label={`${label} ${t('from')} — ${dayLabel}`}
            className="w-32"
          />
          <span aria-hidden="true">–</span>
          <Input
            type="time"
            value={r.to}
            onChange={(e) => set(r.key, { to: e.target.value })}
            aria-label={`${label} ${t('to')} — ${dayLabel}`}
            className="w-32"
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange(ranges.filter((x) => x.key !== r.key))}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            <span className="sr-only">
              {tc('remove')}: {label} {r.from}–{r.to}, {dayLabel}
            </span>
          </Button>
        </div>
      ))}
    </div>
  );
}
