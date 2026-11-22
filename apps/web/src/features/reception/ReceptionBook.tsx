'use client';

import { ErrorState, LoadingState } from '@/components/common/States';
import { usePatient } from '@/features/patients/api';

import { DeskPage } from './DeskPage';
import { StaffBookingFlow } from './StaffBookingFlow';

/** `patientId` comes from the URL (the "Book" action in the patients list). */
export function ReceptionBook({ patientId }: { patientId: string | null }) {
  return (
    <DeskPage section="book">
      {(timeZone) => <BookWithPatient timeZone={timeZone} patientId={patientId} />}
    </DeskPage>
  );
}

function BookWithPatient({ timeZone, patientId }: { timeZone: string; patientId: string | null }) {
  const patient = usePatient(patientId);
  if (patientId && patient.isPending) return <LoadingState />;
  if (patientId && patient.isError) return <ErrorState error={patient.error} />;
  return <StaffBookingFlow timeZone={timeZone} initialPatient={patient.data ?? null} />;
}
