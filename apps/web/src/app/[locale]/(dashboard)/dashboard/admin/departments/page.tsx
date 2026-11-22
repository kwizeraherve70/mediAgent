import { AdminPage } from '@/features/dashboard/AdminPage';
import { DepartmentsManager } from '@/features/departments/DepartmentsManager';

export default function Page() {
  return (
    <AdminPage section="departments">
      <DepartmentsManager />
    </AdminPage>
  );
}
