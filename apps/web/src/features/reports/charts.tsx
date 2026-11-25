'use client';

import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';

import { Card, CardBody } from '@/components/ui/Card';
import { cn } from '@/lib/cn';

/**
 * Report figures. One accent hue (brand-700) on white; tracks are the lighter step of the same
 * ramp (brand-50). Text never wears the bar colour. Every mark has a hover/focus tooltip, and
 * every chart can be read as a table.
 */

export function StatTile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-line bg-surface px-4 py-3">
      <span className="text-sm text-ink-muted">{label}</span>
      <span className="font-display text-2xl font-semibold text-ink tabular-nums">{value}</span>
      {note && <span className="text-xs text-ink-muted">{note}</span>}
    </div>
  );
}

export interface Row {
  key: string;
  label: string;
  value: number;
  /** What the row shows: "12" or "45%". */
  display: string;
  /** Extra tooltip line, e.g. "540 of 1,200 min". */
  detail?: string;
}

/** A card with a title, a short definition, the chart, and its data as a table on demand. */
export function ChartCard({
  title,
  definition,
  rows,
  valueHeader,
  children,
  empty,
}: {
  title: string;
  definition: string;
  rows: Row[];
  valueHeader: string;
  children: ReactNode;
  empty?: boolean;
}) {
  const t = useTranslations('reports');
  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">{title}</h2>
          <p className="mt-0.5 text-sm text-ink-muted">{definition}</p>
        </div>
        {empty ? <p className="py-4 text-sm text-ink-muted">{t('noData')}</p> : children}
        {!empty && (
          <details className="text-sm">
            <summary className="cursor-pointer text-ink-muted select-none hover:text-ink">
              {t('showTable')}
            </summary>
            <table className="mt-2 w-full text-left">
              <thead>
                <tr className="border-b border-line text-ink-muted">
                  <th className="py-1 font-medium">{t('item')}</th>
                  <th className="py-1 text-right font-medium">{valueHeader}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-b border-line/60">
                    <td className="py-1">{r.label}</td>
                    <td className="py-1 text-right tabular-nums">
                      {r.display}
                      {r.detail ? <span className="ml-2 text-ink-muted">{r.detail}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </CardBody>
    </Card>
  );
}

function Tooltip({ id, row, className }: { id: string; row: Row; className?: string }) {
  return (
    <span
      id={id}
      role="tooltip"
      className={cn(
        'pointer-events-none absolute z-10 rounded-md bg-ink px-2 py-1 text-xs whitespace-nowrap text-white shadow',
        className,
      )}
    >
      <strong className="font-semibold">{row.display}</strong> {row.label}
      {row.detail ? <span className="block text-white/80">{row.detail}</span> : null}
    </span>
  );
}

/**
 * Horizontal bars on one baseline: a name, a bar and a figure per row (ranked lists, or a meter
 * list when `max` is the whole, e.g. 1 for rates). The whole row is the hover/focus target.
 */
export function BarList({ rows, max, label }: { rows: Row[]; max?: number; label: string }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  const [active, setActive] = useState<string | null>(null);
  const id = useId();
  return (
    <ul aria-label={label} className="flex flex-col gap-2">
      {rows.map((r) => {
        const share = Math.min(1, r.value / top);
        return (
          <li
            key={r.key}
            tabIndex={0}
            aria-describedby={active === r.key ? `${id}-${r.key}` : undefined}
            onPointerEnter={() => setActive(r.key)}
            onPointerLeave={() => setActive(null)}
            onFocus={() => setActive(r.key)}
            onBlur={() => setActive(null)}
            className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-1 py-1 outline-none focus-visible:ring-2 focus-visible:ring-brand-700 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto]"
          >
            {/* Narrow screens: name and figure on one line, the bar below them. */}
            <span className="min-w-0 text-sm text-ink sm:truncate">{r.label}</span>
            <span
              className="col-span-2 row-start-2 h-3 rounded-r bg-brand-50 sm:col-span-1 sm:col-start-2 sm:row-start-1"
              aria-hidden="true"
            >
              <span
                className="block h-3 rounded-r-[4px] bg-brand-700"
                style={{ width: `${share * 100}%`, minWidth: r.value > 0 ? 2 : 0 }}
              />
            </span>
            <span className="col-start-2 row-start-1 text-right text-sm text-ink tabular-nums sm:col-start-3">
              {r.display}
            </span>
            {active === r.key && (
              <Tooltip id={`${id}-${r.key}`} row={r} className="-top-8 left-1/3" />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Vertical columns on one baseline (hours of the day, weekdays). Columns ≤ 24 px with a 2 px gap;
 * only every `labelEvery`-th category is labelled on the axis; the busiest one shows its value.
 */
export function ColumnChart({
  rows,
  label,
  labelEvery = 1,
}: {
  rows: Row[];
  label: string;
  labelEvery?: number;
}) {
  const top = Math.max(1, ...rows.map((r) => r.value));
  const peak = rows.reduce<Row | null>(
    (best, r) => (!best || r.value > best.value ? r : best),
    null,
  );
  const [active, setActive] = useState<string | null>(null);
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <ul aria-label={label} className="flex h-36 items-end gap-0.5 border-b border-line">
        {rows.map((r) => (
          <li
            key={r.key}
            tabIndex={0}
            aria-label={`${r.label}: ${r.display}`}
            aria-describedby={active === r.key ? `${id}-${r.key}` : undefined}
            onPointerEnter={() => setActive(r.key)}
            onPointerLeave={() => setActive(null)}
            onFocus={() => setActive(r.key)}
            onBlur={() => setActive(null)}
            className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-end outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            {peak && peak.key === r.key && r.value > 0 && (
              <span className="mb-0.5 text-[10px] text-ink-muted tabular-nums">{r.display}</span>
            )}
            <span
              aria-hidden="true"
              className={cn(
                'block w-full max-w-6 rounded-t-[4px]',
                active === r.key ? 'bg-brand-800' : 'bg-brand-700',
              )}
              style={{ height: `${(r.value / top) * 100}%`, minHeight: r.value > 0 ? 2 : 0 }}
            />
            {active === r.key && (
              <Tooltip id={`${id}-${r.key}`} row={r} className="bottom-full mb-1" />
            )}
          </li>
        ))}
      </ul>
      <div aria-hidden="true" className="flex gap-0.5">
        {rows.map((r, i) => (
          <span key={r.key} className="min-w-0 flex-1 text-center text-[10px] text-ink-muted">
            {i % labelEvery === 0 ? r.key : ''}
          </span>
        ))}
      </div>
    </div>
  );
}
