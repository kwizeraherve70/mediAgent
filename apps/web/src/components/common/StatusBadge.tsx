import { useTranslations } from 'next-intl';

import type { AppointmentStatusDto } from '@mediagent/shared';

import { Badge } from '@/components/ui/Badge';

const tone = {
  HELD: 'warning',
  PENDING: 'warning',
  CONFIRMED: 'success',
  COMPLETED: 'success',
  NO_SHOW: 'danger',
  CANCELLED: 'danger',
} as const;

/** Appointment status as a translated label (never colour alone). */
export function StatusBadge({ status }: { status: AppointmentStatusDto }) {
  const t = useTranslations('status');
  return <Badge tone={tone[status]}>{t(status)}</Badge>;
}
