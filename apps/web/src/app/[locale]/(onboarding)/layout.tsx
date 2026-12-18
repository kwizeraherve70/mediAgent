import type { ReactNode } from 'react';

import { AuthLayout } from '@/components/layout/AuthLayout';
import { StaffProviders } from '@/components/providers/StaffProviders';

/** Sign-up: the auth header with a wide, two-column page instead of the narrow card. */
export default function OnboardingGroupLayout({ children }: { children: ReactNode }) {
  return (
    <StaffProviders>
      <AuthLayout wide>{children}</AuthLayout>
    </StaffProviders>
  );
}
