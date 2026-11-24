'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { InboxView } from '@mediagent/shared';

import { DeskPage } from '@/features/reception/DeskPage';
import { cn } from '@/lib/cn';

import { useInboxLive, type LiveStatus } from './api';
import { InboxConversation } from './InboxConversation';
import { InboxList } from './InboxList';

/**
 * `/dashboard/reception/inbox`: the assistant's conversations, live. Small screens show the list
 * or one conversation; large screens show both side by side.
 */
export function InboxPage() {
  return (
    <DeskPage section="inbox" actions={<LiveIndicator />}>
      {(timeZone) => <Inbox timeZone={timeZone} />}
    </DeskPage>
  );
}

function Inbox({ timeZone }: { timeZone: string }) {
  const t = useTranslations('inbox');
  const [view, setView] = useState<InboxView>('attention');
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <div className={cn('min-w-0', selected && 'hidden lg:block')}>
        <InboxList
          view={view}
          onViewChange={setView}
          selectedId={selected}
          onSelect={setSelected}
          timeZone={timeZone}
        />
      </div>
      <section
        aria-label={t('conversationLabel')}
        className={cn('min-w-0', !selected && 'hidden lg:block')}
      >
        {selected ? (
          <InboxConversation
            key={selected}
            id={selected}
            timeZone={timeZone}
            onBack={() => setSelected(null)}
          />
        ) : (
          <p className="rounded-lg border border-dashed border-line p-6 text-sm text-ink-muted">
            {t('pickConversation')}
          </p>
        )}
      </section>
    </div>
  );
}

function LiveIndicator() {
  const t = useTranslations('inbox');
  const status: LiveStatus = useInboxLive();
  return (
    <span role="status" className="flex items-center gap-2 text-sm text-ink-muted">
      <span
        aria-hidden="true"
        className={cn(
          'size-2 rounded-full',
          status === 'live' ? 'bg-success' : status === 'offline' ? 'bg-danger' : 'bg-warning',
        )}
      />
      {t(`live.${status}`)}
    </span>
  );
}
