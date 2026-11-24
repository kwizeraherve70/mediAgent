'use client';

import { Headset } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { ChatConversationDto } from '@mediagent/shared';

/** Says when reception has been asked to join, or has taken over. */
export function HandoffBanner({ conversation }: { conversation: ChatConversationDto }) {
  const t = useTranslations('chat');
  if (conversation.state === 'AI' && !conversation.handoffRequested) return null;
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-lg border border-info/30 bg-info/5 px-3 py-2 text-sm text-ink"
    >
      <Headset aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
      {conversation.state === 'HUMAN' ? t('humanActive') : t('handoffRequested')}
    </div>
  );
}
