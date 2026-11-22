import { AdminOverview } from '@/features/dashboard/AdminOverview';
import { AdminPage } from '@/features/dashboard/AdminPage';

export default function Page() {
  return (
    <AdminPage section="overview">
      <AdminOverview />
    </AdminPage>
  );
}
