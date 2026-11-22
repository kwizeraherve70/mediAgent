'use client';

import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { PageHeader } from '@/components/common/PageHeader';
import { StaffStatusBadge } from '@/components/common/StaffStatusBadge';
import { ErrorState, LoadingState } from '@/components/common/States';
import { useHospital } from '@/features/hospital/api';
import { TimeBlocksManager } from '@/features/schedule/TimeBlocksManager';
import { WeekScheduleEditor } from '@/features/schedule/WeekScheduleEditor';
import { Link } from '@/i18n/navigation';

import { useDoctor } from './api';
import { DoctorProfileForm } from './DoctorProfileForm';

export function DoctorDetail({ doctorId }: { doctorId: string }) {
  const t = useTranslations('admin.doctors');
  const doctor = useDoctor(doctorId);
  const hospital = useHospital();

  if (doctor.isPending || hospital.isPending) return <LoadingState />;
  if (doctor.isError)
    return <ErrorState error={doctor.error} onRetry={() => void doctor.refetch()} />;
  if (hospital.isError)
    return <ErrorState error={hospital.error} onRetry={() => void hospital.refetch()} />;

  return (
    <>
      <Link
        href="/dashboard/admin/doctors"
        className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t('back')}
      </Link>
      <PageHeader
        title={doctor.data.fullName}
        description={`${doctor.data.title} · ${doctor.data.email}`}
        actions={<StaffStatusBadge status={doctor.data.accountStatus} />}
      />
      <div className="flex flex-col gap-6">
        <DoctorProfileForm doctor={doctor.data} />
        <WeekScheduleEditor doctorId={doctorId} />
        <TimeBlocksManager doctorId={doctorId} timeZone={hospital.data.timezone} />
      </div>
    </>
  );
}
