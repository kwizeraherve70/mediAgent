import { BillingPage } from '@/features/billing/BillingPage';
import { AdminPage } from '@/features/dashboard/AdminPage';

interface PageProps {
  searchParams: Promise<{ checkout?: string | string[] }>;
}

export default async function Page({ searchParams }: PageProps) {
  // Dodo's checkout returns here with ?checkout=done.
  const { checkout } = await searchParams;
  return (
    <AdminPage section="billing">
      <BillingPage returnedFromCheckout={checkout === 'done'} />
    </AdminPage>
  );
}
