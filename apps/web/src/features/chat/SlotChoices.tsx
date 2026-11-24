'use client';

import { Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { ChatSlotDto } from '@mediagent/shared';

interface SlotChoicesProps {
  slots: ChatSlotDto[];
  disabled: boolean;
  onPick: (slot: ChatSlotDto) => void;
}

/** The free times from the assistant's last answer, as tappable cards. */
export function SlotChoices({ slots, disabled, onPick }: SlotChoicesProps) {
  const t = useTranslations('chat');
  if (slots.length === 0) return null;
  return (
    <section aria-label={t('slotsTitle')} className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-ink-muted">{t('slotsTitle')}</h2>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {slots.map((slot) => (
          <li key={`${slot.doctorId}-${slot.startsAt}`}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(slot)}
              className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2 text-left hover:border-brand-700 hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Clock aria-hidden="true" className="size-4 shrink-0 text-brand-700" />
              <span>
                <span className="block text-base font-medium text-ink">{slot.local}</span>
                {slot.doctor && <span className="block text-sm text-ink-muted">{slot.doctor}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
