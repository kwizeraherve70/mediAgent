'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import type { StaffRole } from '@mediagent/shared';

import { EmptyState } from '@/components/common/States';
import { useCurrentHospital } from '@/features/auth/useCurrentHospital';

/** Shows children only for the given roles. The API enforces the same rules; this is for UX. */
export function RoleGate({ roles, children }: { roles: StaffRole[]; children: ReactNode }) {
  const t = useTranslations('dashboard.forbidden');
  const { current } = useCurrentHospital();
  if (!current || !roles.includes(current.role)) {
    return (
      <EmptyState>
        <span className="block font-semibold text-ink">{t('title')}</span>
        {t('description')}
      </EmptyState>
    );
  }
  return children;
}
