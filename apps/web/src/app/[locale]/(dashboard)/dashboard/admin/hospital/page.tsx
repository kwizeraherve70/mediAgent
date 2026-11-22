import { AdminPage } from '@/features/dashboard/AdminPage';
import { HospitalSettings } from '@/features/hospital/HospitalSettings';

export default function Page() {
  return (
    <AdminPage section="hospital">
      <HospitalSettings />
    </AdminPage>
  );
}
