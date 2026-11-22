'use client';

import { ErrorState, LoadingState } from '@/components/common/States';

import { useBookingPolicy, useHospital, useOperatingHours } from './api';
import { BookingPolicyForm } from './BookingPolicyForm';
import { HospitalProfileForm } from './HospitalProfileForm';
import { OperatingHoursForm } from './OperatingHoursForm';

export function HospitalSettings() {
  const hospital = useHospital();
  const hours = useOperatingHours();
  if (hospital.isPending || hours.isPending) return <LoadingState />;
  if (hospital.isError)
    return <ErrorState error={hospital.error} onRetry={() => void hospital.refetch()} />;
  if (hours.isError) return <ErrorState error={hours.error} onRetry={() => void hours.refetch()} />;
  return (
    <div className="flex flex-col gap-6">
      <HospitalProfileForm hospital={hospital.data} />
      <OperatingHoursForm hours={hours.data} />
    </div>
  );
}

export function BookingPolicySettings() {
  const policy = useBookingPolicy();
  if (policy.isPending) return <LoadingState />;
  if (policy.isError)
    return <ErrorState error={policy.error} onRetry={() => void policy.refetch()} />;
  return <BookingPolicyForm policy={policy.data} />;
}
