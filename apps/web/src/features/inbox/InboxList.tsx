'use client';

import { useLocale, useTranslations } from 'next-intl';

import { INBOX_VIEWS, type InboxConversationDto, type InboxView } from '@mediagent/shared';

import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { cn } from '@/lib/cn';
import { formatDateTime } from '@/lib/format';

import { useInboxList } from './api';
import { ConversationBadges, conversationTitle } from './ConversationBadges';

interface InboxListProps {
  view: InboxView;
  onViewChange: (view: InboxView) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  timeZone: string;
}

/** The view switcher and the conversations in the chosen view. */
export function InboxList({ view, onViewChange, selectedId, onSelect, timeZone }: InboxListProps) {
  const t = useTranslations('inbox');
  const locale = useLocale();
  const list = useInboxList(view);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div
        role="group"
        aria-label={t('viewsLabel')}
        className="flex flex-wrap gap-1 rounded-lg border border-line bg-surface p-1"
      >
        {INBOX_VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={v === view}
            onClick={() => onViewChange(v)}
            className={cn(
              'min-h-9 flex-1 rounded-md px-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:outline-none',
              v === view ? 'bg-brand-700 text-white' : 'text-ink-muted hover:bg-canvas',
            )}
          >
            {t(`views.${v}`)}
          </button>
        ))}
      </div>
      <p className="text-sm text-ink-muted">{t(`viewHints.${view}`)}</p>

      {list.isPending ? (
        <LoadingState />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <EmptyState>{t(`empty.${view}`)}</EmptyState>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.data.map((c) => (
            <li key={c.id}>
              <ConversationRow
                conversation={c}
                selected={c.id === selectedId}
                when={formatDateTime(c.lastMessageAt, locale, timeZone)}
                onSelect={() => onSelect(c.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ConversationRow({
  conversation,
  selected,
  when,
  onSelect,
}: {
  conversation: InboxConversationDto;
  selected: boolean;
  when: string;
  onSelect: () => void;
}) {
  const t = useTranslations('inbox');
  const emergency = conversation.handoffReason === 'EMERGENCY';
  const last = conversation.lastMessage;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'flex w-full flex-col gap-1.5 rounded-lg border bg-surface px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:outline-none',
        selected ? 'border-brand-700 ring-1 ring-brand-700' : 'border-line hover:border-ink-muted',
        emergency && !selected && 'border-danger',
      )}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="truncate font-medium">{conversationTitle(conversation, t)}</span>
        <span className="shrink-0 text-xs text-ink-muted">{when}</span>
      </span>
      <ConversationBadges conversation={conversation} />
      {last && (
        <span className="line-clamp-2 text-sm text-ink-muted">
          <span className="font-medium">{t(`roles.${last.role}`)}:</span> {last.content}
        </span>
      )}
    </button>
  );
}
