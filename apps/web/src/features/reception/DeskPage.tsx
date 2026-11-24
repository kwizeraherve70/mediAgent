'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState, LoadingState } from '@/components/common/States';
import { RoleGate } from '@/features/dashboard/RoleGate';
import { useHospital } from '@/features/hospital/api';

type Section = 'board' | 'book' | 'patients' | 'notifications' | 'inbox';

/** Front-desk page frame: reception + admins, translated header, hospital timezone loaded. */
export function DeskPage({
  section,
  actions,
  children,
}: {
  section: Section;
  actions?: ReactNode;
  children: (timeZone: string) => ReactNode;
}) {
  const t = useTranslations(`reception.${section}`);
  return (
    <RoleGate roles={['RECEPTIONIST', 'HOSPITAL_ADMIN']}>
      <PageHeader title={t('title')} description={t('description')} actions={actions} />
      <WithTimeZone>{children}</WithTimeZone>
    </RoleGate>
  );
}

export function WithTimeZone({ children }: { children: (timeZone: string) => ReactNode }) {
  const hospital = useHospital();
  if (hospital.isPending) return <LoadingState />;
  if (hospital.isError) {
    return <ErrorState error={hospital.error} onRetry={() => void hospital.refetch()} />;
  }
  return children(hospital.data.timezone);
}
