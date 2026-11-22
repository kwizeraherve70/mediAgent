'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { formatCalendarDate } from '@/lib/format';
import { addDays } from '@/lib/time';

interface DayNavigatorProps {
  date: string;
  today: string;
  onChange: (date: string) => void;
}

/** Previous / today / next and a date input, for day views. Dates are hospital-local. */
export function DayNavigator({ date, today, onChange }: DayNavigatorProps) {
  const t = useTranslations('appointments.board');
  const locale = useLocale();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" size="sm" onClick={() => onChange(addDays(date, -1))}>
        <ChevronLeft aria-hidden="true" className="size-4" />
        <span className="sr-only">{t('previousDay')}</span>
      </Button>
      <Button
        variant="secondary"
        size="sm"
        disabled={date === today}
        onClick={() => onChange(today)}
      >
        {t('today')}
      </Button>
      <Button variant="secondary" size="sm" onClick={() => onChange(addDays(date, 1))}>
        <ChevronRight aria-hidden="true" className="size-4" />
        <span className="sr-only">{t('nextDay')}</span>
      </Button>
      <label htmlFor="board-date" className="sr-only">
        {t('date')}
      </label>
      <Input
        id="board-date"
        type="date"
        value={date}
        onChange={(event) => event.target.value && onChange(event.target.value)}
        className="min-h-9 w-auto"
      />
      <p className="font-medium text-ink" aria-live="polite">
        {formatCalendarDate(date, locale)}
      </p>
    </div>
  );
}
