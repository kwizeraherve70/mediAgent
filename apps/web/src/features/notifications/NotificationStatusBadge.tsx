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

/** Message delivery status as a translated label (never colour alone). */
export function NotificationStatusBadge({ status }: { status: NotificationStatus }) {
  const t = useTranslations('notifications.status');
  return <Badge tone={tone[status]}>{t(status)}</Badge>;
}
