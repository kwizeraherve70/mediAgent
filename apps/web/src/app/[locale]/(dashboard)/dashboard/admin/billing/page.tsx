import { BillingPage } from '@/features/billing/BillingPage';
import { AdminPage } from '@/features/dashboard/AdminPage';

export default function Page() {
  return (
    <AdminPage section="billing">
      <BillingPage />
    </AdminPage>
  );
}
