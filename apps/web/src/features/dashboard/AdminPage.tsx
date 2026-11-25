'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { PageHeader } from '@/components/common/PageHeader';

import { RoleGate } from './RoleGate';

type Section =
  | 'overview'
  | 'hospital'
  | 'departments'
  | 'doctors'
  | 'staff'
  | 'holidays'
  | 'policies'
  | 'reports'
  | 'setup'
  | 'billing';

/** Admin page frame: role gate + translated title and description for the section. */
export function AdminPage({ section, children }: { section: Section; children: ReactNode }) {
  const t = useTranslations(`admin.${section}`);
  return (
    <RoleGate roles={['HOSPITAL_ADMIN']}>
      <PageHeader title={t('title')} description={t('description')} />
      {children}
    </RoleGate>
  );
}
