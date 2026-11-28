import { Clock, Globe, MessageCircle, Phone, UserRound, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CSSProperties, ReactNode } from 'react';

import { cn } from '@/lib/cn';

import styles from './ScheduleDemo.module.css';

type Text = 'phoneFr' | 'frontDesk' | 'whatsappEn' | 'held' | 'webRw' | 'whatsappRw';

/** Animation delays (ms) for the 10:00 race and the 10:30 booking that follows it. */
const HELD_AT = 900;
const BOOKED_AT = 2700;
const NOTE_AT = 3000;
const LATE_AT = 3700;

const delay = (at: number, until?: number) =>
  ({ '--at': `${at}ms`, ...(until && { '--until': `${until}ms` }) }) as CSSProperties;

/**
 * The home page hero: one clinic morning booked from every channel, ending with the moment the
 * booking engine exists for (two requests for one time, one booking). Purely illustrative.
 */
export function ScheduleDemo() {
  const t = useTranslations('home.schedule');

  const booked = (icon: LucideIcon, text: Text, tone: 'brand' | 'warning' = 'brand') => {
    const Icon = icon;
    return (
      <span
        className={cn(
          'flex min-h-10 items-center gap-2.5 rounded-lg border px-3 py-2 text-sm text-ink',
          tone === 'brand' ? 'border-brand-700/25 bg-brand-50' : 'border-warning/40 bg-warning/10',
        )}
      >
        <Icon
          aria-hidden="true"
          className={cn('size-4 shrink-0', tone === 'brand' ? 'text-brand-700' : 'text-warning')}
        />
        {t(text)}
      </span>
    );
  };
  const free = (
    <span className="flex min-h-10 items-center rounded-lg border border-dashed border-line px-3 py-2 text-sm text-ink-muted">
      {t('free')}
    </span>
  );
  /** Layers that swap in place, so nothing below moves. */
  const stack = (...layers: ReactNode[]) => (
    <span className="grid *:[grid-area:1/1]">{layers}</span>
  );

  const rows: { time: string; slot: ReactNode }[] = [
    { time: '08:00', slot: booked(Phone, 'phoneFr') },
    { time: '08:30', slot: booked(UserRound, 'frontDesk') },
    { time: '09:00', slot: free },
    { time: '09:30', slot: booked(MessageCircle, 'whatsappEn') },
    {
      time: '10:00',
      slot: (
        <>
          {stack(
            <span key="free" aria-hidden="true" className={styles.vanish} style={delay(HELD_AT)}>
              {free}
            </span>,
            <span
              key="held"
              aria-hidden="true"
              className={styles.flash}
              style={delay(HELD_AT, BOOKED_AT)}
            >
              {booked(Clock, 'held', 'warning')}
            </span>,
            <span key="booked" className={styles.appear} style={delay(BOOKED_AT)}>
              {booked(Globe, 'webRw')}
            </span>,
          )}
          <span
            className={cn('mt-2 block text-sm text-ink-muted', styles.appear)}
            style={delay(NOTE_AT)}
          >
            {t('conflict')}
          </span>
        </>
      ),
    },
    {
      time: '10:30',
      slot: stack(
        <span key="free" aria-hidden="true" className={styles.vanish} style={delay(LATE_AT)}>
          {free}
        </span>,
        <span key="booked" className={styles.appear} style={delay(LATE_AT)}>
          {booked(MessageCircle, 'whatsappRw')}
        </span>,
      ),
    },
    { time: '11:00', slot: free },
  ];

  return (
    <figure className="self-center rounded-xl border border-line bg-surface">
      <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-3 sm:px-5">
        <span className="font-display font-semibold">{t('department')}</span>
        <span className="text-sm text-ink-muted">{t('day')}</span>
      </div>
      <ol className="divide-y divide-line">
        {rows.map((row) => (
          <li
            key={row.time}
            className="grid grid-cols-[3rem_minmax(0,1fr)] gap-3 px-4 py-2.5 sm:px-5"
          >
            <time dateTime={row.time} className="pt-2.5 text-sm text-ink-muted tabular-nums">
              {row.time}
            </time>
            <div>{row.slot}</div>
          </li>
        ))}
      </ol>
      <figcaption className="border-t border-line px-4 py-3 text-sm text-ink-muted sm:px-5">
        {t('caption')}
      </figcaption>
    </figure>
  );
}
