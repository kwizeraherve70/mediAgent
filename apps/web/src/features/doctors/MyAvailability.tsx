'use client';

import { useTranslations } from 'next-intl';

import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { useHospital } from '@/features/hospital/api';
import { TimeBlocksManager } from '@/features/schedule/TimeBlocksManager';
import { WeekScheduleEditor } from '@/features/schedule/WeekScheduleEditor';

import { useMyDoctor } from './api';

/** A doctor manages their own weekly hours and time off. */
export function MyAvailability() {
  const t = useTranslations('dashboard.doctor');
  const mine = useMyDoctor();
  const hospital = useHospital();

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {mine.isPending || hospital.isPending ? (
        <LoadingState />
      ) : mine.isError ? (
        <ErrorState error={mine.error} onRetry={() => void mine.refetch()} />
      ) : hospital.isError ? (
        <ErrorState error={hospital.error} onRetry={() => void hospital.refetch()} />
      ) : !mine.data ? (
        <EmptyState>{t('noProfile')}</EmptyState>
      ) : (
        <div className="flex flex-col gap-6">
          <WeekScheduleEditor doctorId={mine.data.id} />
          <TimeBlocksManager doctorId={mine.data.id} timeZone={hospital.data.timezone} />
        </div>
      )}
    </>
  );
}
