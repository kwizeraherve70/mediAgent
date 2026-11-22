import { useTranslations } from 'next-intl';

import type { StaffStatus } from '@mediagent/shared';

import { Badge } from '@/components/ui/Badge';

const tone = { ACTIVE: 'success', INVITED: 'warning', INACTIVE: 'neutral' } as const;

export function StaffStatusBadge({ status }: { status: StaffStatus }) {
  const t = useTranslations('staffStatus');
  return <Badge tone={tone[status]}>{t(status)}</Badge>;
}
