'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';

import type { SlotDto } from '@mediagent/shared';

import { cn } from '@/lib/cn';
import { formatShortDate, formatTime, localHour } from '@/lib/format';
import { addDays, localDateOf } from '@/lib/time';

interface SlotPickerProps {
  slots: SlotDto[];
  timeZone: string;
  /** First local date shown ("YYYY-MM-DD") and how many days follow it. */
  from: string;
  days: number;
  selected: SlotDto | null;
  onSelect: (slot: SlotDto) => void;
  /** When slots come from several doctors, label each slot with the doctor. */
  doctorLabel?: (doctorId: string) => string;
}

const sameSlot = (a: SlotDto | null, b: SlotDto) =>
  a !== null && a.doctorId === b.doctorId && a.startsAt === b.startsAt;

/** Date strip + time buttons grouped by part of day. Times are shown in the hospital's zone. */
export function SlotPicker({
  slots,
  timeZone,
  from,
  days,
  selected,
  onSelect,
  doctorLabel,
}: SlotPickerProps) {
  const t = useTranslations('slots');
  const locale = useLocale();

  const byDate = useMemo(() => {
    const map = new Map<string, SlotDto[]>();
    for (const slot of slots) {
      const date = localDateOf(slot.startsAt, timeZone);
      map.set(date, [...(map.get(date) ?? []), slot]);
    }
    return map;
  }, [slots, timeZone]);

  const dates = useMemo(
    () => Array.from({ length: days }, (_, i) => addDays(from, i)),
    [from, days],
  );
  const firstWithSlots = dates.find((d) => byDate.has(d)) ?? null;
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const activeDate =
    chosenDate && dates.includes(chosenDate)
      ? chosenDate
      : selected
        ? localDateOf(selected.startsAt, timeZone)
        : firstWithSlots;

  if (!firstWithSlots) {
    return <p className="py-6 text-center text-base text-ink-muted">{t('none', { days })}</p>;
  }

  const daySlots = (activeDate && byDate.get(activeDate)) || [];
  const groups = [
    { key: 'morning', slots: daySlots.filter((s) => localHour(s.startsAt, timeZone) < 12) },
    {
      key: 'afternoon',
      slots: daySlots.filter((s) => {
        const h = localHour(s.startsAt, timeZone);
        return h >= 12 && h < 17;
      }),
    },
    { key: 'evening', slots: daySlots.filter((s) => localHour(s.startsAt, timeZone) >= 17) },
  ] as const;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {/* min-w-0: a fieldset defaults to min-content width, which would stop the strip scrolling. */}
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-medium text-ink">{t('chooseDay')}</legend>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">
          {dates.map((date) => {
            const count = byDate.get(date)?.length ?? 0;
            const active = date === activeDate;
            return (
              <button
                key={date}
                type="button"
                disabled={count === 0}
                aria-pressed={active}
                onClick={() => setChosenDate(date)}
                className={cn(
                  'flex min-h-14 min-w-20 shrink-0 flex-col items-center justify-center rounded-lg border px-2 text-sm',
                  active
                    ? 'border-brand-700 bg-brand-700 text-white'
                    : 'border-line bg-surface text-ink hover:border-brand-700',
                  count === 0 && 'cursor-not-allowed border-line bg-canvas text-ink-muted',
                )}
              >
                <span className="font-medium">{formatShortDate(date, locale)}</span>
                <span className={cn('text-xs', active ? 'text-white' : 'text-ink-muted')}>
                  {count === 0 ? t('noTimes') : t('count', { count })}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {groups.map(
        (group) =>
          group.slots.length > 0 && (
            <fieldset key={group.key} className="min-w-0">
              <legend className="mb-2 text-sm font-medium text-ink">{t(group.key)}</legend>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {group.slots.map((slot) => {
                  const active = sameSlot(selected, slot);
                  return (
                    <button
                      key={`${slot.doctorId}-${slot.startsAt}`}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelect(slot)}
                      className={cn(
                        'flex min-h-11 flex-col items-center justify-center rounded-lg border px-2 py-1 text-base tabular-nums',
                        active
                          ? 'border-brand-700 bg-brand-700 text-white'
                          : 'border-line bg-surface text-ink hover:border-brand-700 hover:bg-brand-50',
                      )}
                    >
                      <span className="font-medium">
                        {formatTime(slot.startsAt, locale, timeZone)}
                      </span>
                      {doctorLabel && (
                        <span
                          className={cn(
                            'max-w-full truncate text-xs',
                            active ? 'text-white' : 'text-ink-muted',
                          )}
                        >
                          {doctorLabel(slot.doctorId)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ),
      )}
    </div>
  );
}
