import { AdminPage } from '@/features/dashboard/AdminPage';
import { StaffManager } from '@/features/staff/StaffManager';

export default function Page() {
  return (
    <AdminPage section="staff">
      <StaffManager />
    </AdminPage>
  );
}
