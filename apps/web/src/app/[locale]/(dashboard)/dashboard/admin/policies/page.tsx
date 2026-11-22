import { AdminPage } from '@/features/dashboard/AdminPage';
import { BookingPolicySettings } from '@/features/hospital/HospitalSettings';

export default function Page() {
  return (
    <AdminPage section="policies">
      <BookingPolicySettings />
    </AdminPage>
  );
}
