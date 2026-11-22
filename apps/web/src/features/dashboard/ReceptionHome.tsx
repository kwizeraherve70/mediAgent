'use client';

import { useTranslations } from 'next-intl';

import { PageHeader } from '@/components/common/PageHeader';

/** Placeholder until the reception board ships in Phase 4. */
export function ReceptionHome() {
  const t = useTranslations('dashboard.reception');
  return <PageHeader title={t('title')} description={t('description')} />;
}
