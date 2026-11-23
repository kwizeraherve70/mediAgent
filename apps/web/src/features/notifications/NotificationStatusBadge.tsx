import { useTranslations } from 'next-intl';

import type { NotificationStatus } from '@mediagent/shared';

import { Badge } from '@/components/ui/Badge';

const tone = {
  QUEUED: 'neutral',
  SENDING: 'info',
  SENT: 'success',
  FAILED: 'danger',
  SKIPPED: 'neutral',
  CANCELLED: 'neutral',
} as const;

export interface NotificationStatusBadgeProps {
  status: NotificationStatus;
  /** For SKIPPED: `NO_EMAIL` (the patient has no address) or `NOT_RELEVANT`. */
  reason?: string | null;
}

/** Message delivery status as a translated label (never colour alone). */
export function NotificationStatusBadge({ status, reason }: NotificationStatusBadgeProps) {
  const t = useTranslations('notifications');
  if (status === 'SKIPPED' && reason === 'NO_EMAIL') {
    return <Badge tone="warning">{t('noEmail')}</Badge>;
  }
  return <Badge tone={tone[status]}>{t(`status.${status}`)}</Badge>;
}
