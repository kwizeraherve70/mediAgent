'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { REPORT_MAX_DAYS, type ReportDto } from '@mediagent/shared';

import { ErrorState, LoadingState } from '@/components/common/States';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { AdminPage } from '@/features/dashboard/AdminPage';
import { WithTimeZone } from '@/features/reception/DeskPage';
import { cn } from '@/lib/cn';
import { addDays, localDateOf } from '@/lib/time';

import { useReport } from './api';
import { BarList, ChartCard, ColumnChart, StatTile, type Row } from './charts';

const PRESETS = [7, 30, 90] as const;

/** `/dashboard/admin/reports`: how bookings, the assistant and the doctors' time are doing. */
export function ReportsPage() {
  return (
    <AdminPage section="reports">
      <WithTimeZone>{(timeZone) => <Reports timeZone={timeZone} />}</WithTimeZone>
    </AdminPage>
  );
}

function Reports({ timeZone }: { timeZone: string }) {
  const t = useTranslations('reports');
  const today = localDateOf(new Date(), timeZone);
  const [range, setRange] = useState({ from: addDays(today, -29), to: today });
  const [draft, setDraft] = useState(range);
  const report = useReport(range);
  const days = (from: string, to: string) =>
    Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const draftDays = days(draft.from, draft.to);
  const draftError =
    !draft.from || !draft.to || draft.from > draft.to
      ? t('range.order')
      : draftDays > REPORT_MAX_DAYS
        ? t('range.tooLong', { max: REPORT_MAX_DAYS })
        : null;

  const apply = (event: FormEvent) => {
    event.preventDefault();
    if (!draftError) setRange(draft);
  };
  const preset = (n: number) => {
    const next = { from: addDays(today, -(n - 1)), to: today };
    setDraft(next);
    setRange(next);
  };

  return (
    <div className="flex flex-col gap-6">
      <form
        onSubmit={apply}
        className="flex flex-wrap items-end gap-3"
        aria-label={t('range.label')}
      >
        <div role="group" aria-label={t('range.presets')} className="flex gap-1">
          {PRESETS.map((n) => {
            const on = range.to === today && days(range.from, range.to) === n;
            return (
              <button
                key={n}
                type="button"
                aria-pressed={on}
                onClick={() => preset(n)}
                className={cn(
                  'min-h-10 rounded-md border px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:outline-none',
                  on
                    ? 'border-brand-700 bg-brand-700 text-white'
                    : 'border-line bg-surface text-ink hover:bg-canvas',
                )}
              >
                {t('range.lastDays', { count: n })}
              </button>
            );
          })}
        </div>
        <Field id="report-from" label={t('range.from')}>
          <Input
            type="date"
            value={draft.from}
            max={today}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            className="w-40"
          />
        </Field>
        <Field id="report-to" label={t('range.to')}>
          <Input
            type="date"
            value={draft.to}
            max={today}
            onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            className="w-40"
          />
        </Field>
        <Button type="submit" variant="secondary" disabled={Boolean(draftError)}>
          {t('range.apply')}
        </Button>
        {draftError && <p className="w-full text-sm text-danger">{draftError}</p>}
      </form>

      {report.isPending ? (
        <LoadingState />
      ) : report.isError ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <div className={cn('flex flex-col gap-6', report.isFetching && 'opacity-60')}>
          <p className="text-sm text-ink-muted">
            {t('period', {
              from: report.data.range.from,
              to: report.data.range.to,
              zone: report.data.range.timeZone,
            })}
          </p>
          <ReportBody r={report.data} />
        </div>
      )}
    </div>
  );
}

function ReportBody({ r }: { r: ReportDto }) {
  const t = useTranslations('reports');
  const tc = useTranslations('channel');
  const ti = useTranslations('inbox');
  const locale = useLocale();
  const pct = (v: number | null) =>
    v === null
      ? '—'
      : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(v);
  const num = (v: number) => new Intl.NumberFormat(locale).format(v);
  const hours = (min: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(min / 60);

  const channelRows: Row[] = r.bookings.byChannel
    .map((c) => ({ key: c.channel, label: tc(c.channel), value: c.count, display: num(c.count) }))
    .sort((a, b) => b.value - a.value);

  const outcomeRows: Row[] = [
    { key: 'resolved', value: r.assistant.resolved },
    { key: 'handedOver', value: r.assistant.handedOver },
    { key: 'other', value: r.assistant.other },
  ].map((o) => ({
    key: o.key,
    label: t(`assistant.${o.key as 'resolved'}`),
    value: o.value,
    display: num(o.value),
    detail: pct(r.assistant.total ? o.value / r.assistant.total : null),
  }));

  const utilRows: Row[] = r.utilization.doctors.map((d) => ({
    key: d.doctorId,
    label: d.name,
    value: d.rate ?? 0,
    display: pct(d.rate),
    detail: t('utilization.detail', {
      booked: hours(d.bookedMinutes),
      capacity: hours(d.capacityMinutes),
    }),
  }));

  const hourRows = (values: number[]): Row[] =>
    values.map((v, h) => {
      const hh = String(h).padStart(2, '0');
      return {
        key: hh,
        label: `${hh}:00–${hh}:59`,
        value: v,
        display: num(v),
      };
    });
  const weekdayRows: Row[] = r.peaks.byStartWeekday.map((v, i) => ({
    key: t(`weekdaysShort.${i}` as 'weekdaysShort.0'),
    label: t(`weekdays.${i}` as 'weekdays.0'),
    value: v,
    display: num(v),
  }));

  const reminderRows: Row[] = [
    { key: 'with', a: r.reminders.withReminder },
    { key: 'without', a: r.reminders.withoutReminder },
  ].map(({ key, a }) => ({
    key,
    label: t(`reminders.${key as 'with'}`),
    value: a.noShowRate ?? 0,
    display: pct(a.noShowRate),
    detail: t('reminders.detail', { noShow: num(a.noShow), total: num(a.attended + a.noShow) }),
  }));

  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  return (
    <>
      <section aria-label={t('headline')} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatTile
          label={t('kpi.bookings')}
          value={num(r.bookings.total)}
          note={t('kpi.cancelled', { count: r.bookings.cancelled })}
        />
        <StatTile
          label={t('kpi.resolution')}
          value={pct(r.assistant.resolutionRate)}
          note={t('kpi.conversations', { count: r.assistant.total })}
        />
        <StatTile label={t('kpi.handoff')} value={pct(r.assistant.handoffRate)} />
        <StatTile
          label={t('kpi.noShow')}
          value={pct(r.attendance.noShowRate)}
          note={t('kpi.unmarked', { count: r.attendance.unmarked })}
        />
        <StatTile label={t('kpi.utilization')} value={pct(r.utilization.overall.rate)} />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title={t('channels.title')}
          definition={t('channels.definition')}
          rows={channelRows}
          valueHeader={t('bookings')}
          empty={r.bookings.total === 0}
        >
          <BarList rows={channelRows} label={t('channels.title')} />
        </ChartCard>

        <ChartCard
          title={t('assistant.title')}
          definition={t('assistant.definition')}
          rows={outcomeRows}
          valueHeader={t('conversations')}
          empty={r.assistant.total === 0}
        >
          <BarList rows={outcomeRows} label={t('assistant.title')} max={r.assistant.total} />
          {r.assistant.handoffReasons.length > 0 && (
            <p className="text-sm text-ink-muted">
              {t('assistant.reasons')}{' '}
              {r.assistant.handoffReasons
                .map((x) => `${ti(`reasons.${x.reason}`)} (${num(x.count)})`)
                .join(' · ')}
            </p>
          )}
        </ChartCard>

        <ChartCard
          title={t('utilization.title')}
          definition={t('utilization.definition')}
          rows={utilRows}
          valueHeader={t('utilization.rate')}
          empty={utilRows.length === 0}
        >
          <BarList rows={utilRows} label={t('utilization.title')} max={1} />
        </ChartCard>

        <ChartCard
          title={t('reminders.title')}
          definition={t('reminders.definition', {
            sent: num(r.reminders.sent),
            failed: num(r.reminders.failed),
          })}
          rows={reminderRows}
          valueHeader={t('kpi.noShow')}
          empty={
            r.reminders.withReminder.noShowRate === null &&
            r.reminders.withoutReminder.noShowRate === null
          }
        >
          <BarList rows={reminderRows} label={t('reminders.title')} max={1} />
        </ChartCard>

        <ChartCard
          title={t('peaks.startTitle')}
          definition={t('peaks.startDefinition')}
          rows={hourRows(r.peaks.byStartHour)}
          valueHeader={t('appointments')}
          empty={sum(r.peaks.byStartHour) === 0}
        >
          <ColumnChart
            rows={hourRows(r.peaks.byStartHour)}
            label={t('peaks.startTitle')}
            labelEvery={3}
          />
        </ChartCard>

        <ChartCard
          title={t('peaks.weekdayTitle')}
          definition={t('peaks.weekdayDefinition')}
          rows={weekdayRows}
          valueHeader={t('appointments')}
          empty={sum(r.peaks.byStartWeekday) === 0}
        >
          <ColumnChart rows={weekdayRows} label={t('peaks.weekdayTitle')} />
        </ChartCard>

        <ChartCard
          title={t('peaks.bookingTitle')}
          definition={t('peaks.bookingDefinition')}
          rows={hourRows(r.peaks.byBookingHour)}
          valueHeader={t('bookings')}
          empty={sum(r.peaks.byBookingHour) === 0}
        >
          <ColumnChart
            rows={hourRows(r.peaks.byBookingHour)}
            label={t('peaks.bookingTitle')}
            labelEvery={3}
          />
        </ChartCard>
      </div>
    </>
  );
}
