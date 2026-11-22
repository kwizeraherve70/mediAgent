import type { ReactNode } from 'react';

import { AuthLayout } from '@/components/layout/AuthLayout';
import { StaffProviders } from '@/components/providers/StaffProviders';

export default function AuthGroupLayout({ children }: { children: ReactNode }) {
  return (
    <StaffProviders>
      <AuthLayout>{children}</AuthLayout>
    </StaffProviders>
  );
}
