'use client';

import { useTranslations } from 'next-intl';

import type { InboxConversationDto } from '@mediagent/shared';

import { Badge } from '@/components/ui/Badge';

type InboxT = ReturnType<typeof useTranslations<'inbox'>>;

/** The patient's name, their email when no name is known, or "Visitor (not signed in)". */
export function conversationTitle(c: InboxConversationDto, t: InboxT): string {
  if (!c.patient) {
    return c.contactPhone ?? (c.channel === 'WHATSAPP' ? t('whatsappUser') : t('visitor'));
  }
  return c.patient.name ?? c.patient.email ?? c.contactPhone ?? t('unnamedPatient');
}

/** State, handoff reason, review flag and channel, as badges. */
export function ConversationBadges({ conversation: c }: { conversation: InboxConversationDto }) {
  const t = useTranslations('inbox');
  return (
    <span className="flex flex-wrap gap-1.5">
      {c.handoffReason === 'EMERGENCY' && <Badge tone="danger">{t('reasons.EMERGENCY')}</Badge>}
      {c.state === 'HUMAN' && (
        <Badge tone="info">
          {c.assignedTo ? t('handledBy', { name: c.assignedTo.name }) : t('states.HUMAN')}
        </Badge>
      )}
      {c.state === 'AI' && c.handoffReason && c.handoffReason !== 'EMERGENCY' && (
        <Badge tone="warning">{t(`reasons.${c.handoffReason}`)}</Badge>
      )}
      {c.state === 'AI' && !c.handoffReason && <Badge tone="brand">{t('states.AI')}</Badge>}
      {c.state === 'CLOSED' && <Badge>{t('states.CLOSED')}</Badge>}
      {c.reviewFlag && !c.reviewedAt && <Badge tone="warning">{t(`flags.${c.reviewFlag}`)}</Badge>}
      <Badge>{t(`channels.${c.channel}`)}</Badge>
    </span>
  );
}
