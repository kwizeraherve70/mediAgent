import { AdminPage } from '@/features/dashboard/AdminPage';
import { HolidaysManager } from '@/features/hospital/HolidaysManager';

export default function Page() {
  return (
    <AdminPage section="holidays">
      <HolidaysManager />
    </AdminPage>
  );
}
