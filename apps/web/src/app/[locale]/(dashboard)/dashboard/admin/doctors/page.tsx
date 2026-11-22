import { AdminPage } from '@/features/dashboard/AdminPage';
import { DoctorsList } from '@/features/doctors/DoctorsList';

export default function Page() {
  return (
    <AdminPage section="doctors">
      <DoctorsList />
    </AdminPage>
  );
}
