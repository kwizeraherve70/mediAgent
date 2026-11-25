import { AdminPage } from '@/features/dashboard/AdminPage';
import { SetupWizard } from '@/features/onboarding/SetupWizard';

export default function Page() {
  return (
    <AdminPage section="setup">
      <SetupWizard />
    </AdminPage>
  );
}
