'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { SlotDto } from '@mediagent/shared';

import { SlotPicker } from '@/components/common/SlotPicker';
import { ErrorState, LoadingState } from '@/components/common/States';
import { Button } from '@/components/ui/Button';
import { addDays, localDateOf } from '@/lib/time';

import { usePublicAvailability } from './api';

/** How far ahead the picker looks (the API caps a request at 31 days). */
export const SLOT_WINDOW_DAYS = 14;

interface SlotStepProps {
  slug: string;
  timeZone: string;
  params: { doctorId: string } | { departmentId: string };
  heading: string;
  selected: SlotDto | null;
  onSelect: (slot: SlotDto) => void;
  doctorLabel?: (doctorId: string) => string;
  onContinue: () => void;
  continuing: boolean;
}

export function SlotStep({
  slug,
  timeZone,
  params,
  heading,
  selected,
  onSelect,
  doctorLabel,
  onContinue,
  continuing,
}: SlotStepProps) {
  const t = useTranslations('booking');
  // Fixed for the life of the step so the query key (and the date strip) stay stable.
  const [from] = useState(() => localDateOf(new Date(), timeZone));
  const availability = usePublicAvailability(slug, {
    ...params,
    from,
    to: addDays(from, SLOT_WINDOW_DAYS - 1),
  });

  return (
    <section className="flex flex-col gap-4 pb-24 sm:pb-0">
      <div>
        <h2 className="font-display text-lg font-semibold sm:text-xl">{t('chooseTime')}</h2>
        <p className="mt-1 text-base text-ink-muted">
          {heading} · {t('timesIn', { zone: timeZone })}
        </p>
      </div>
      {availability.isPending ? (
        <LoadingState />
      ) : availability.isError ? (
        <ErrorState error={availability.error} onRetry={() => void availability.refetch()} />
      ) : (
        <SlotPicker
          slots={availability.data.slots}
          timeZone={timeZone}
          from={from}
          days={SLOT_WINDOW_DAYS}
          selected={selected}
          onSelect={onSelect}
          {...(doctorLabel && { doctorLabel })}
        />
      )}
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface p-4 sm:static sm:border-0 sm:bg-transparent sm:p-0">
        <div className="mx-auto max-w-xl">
          <Button
            size="lg"
            className="w-full"
            disabled={!selected}
            loading={continuing}
            onClick={onContinue}
          >
            {t('continue')}
          </Button>
        </div>
      </div>
    </section>
  );
}
