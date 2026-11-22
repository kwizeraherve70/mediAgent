import { RoleGate } from '@/features/dashboard/RoleGate';
import { DoctorDetail } from '@/features/doctors/DoctorDetail';

export default async function Page({ params }: { params: Promise<{ doctorId: string }> }) {
  const { doctorId } = await params;
  return (
    <RoleGate roles={['HOSPITAL_ADMIN']}>
      <DoctorDetail doctorId={doctorId} />
    </RoleGate>
  );
}
