import type { ReactNode } from 'react';

import { AppShell } from '@/components/layout/AppShell';
import { StaffProviders } from '@/components/providers/StaffProviders';
import { RequireAuth } from '@/features/auth/RequireAuth';

/** Staff dashboard: client-side session, guarded, inside the app shell. */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <StaffProviders>
      <RequireAuth>
        <AppShell>{children}</AppShell>
      </RequireAuth>
    </StaffProviders>
  );
}
