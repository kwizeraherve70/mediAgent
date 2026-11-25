'use client';

import { useEffect } from 'react';

import { LoadingState } from '@/components/common/States';
import { useAuth } from '@/features/auth/AuthProvider';
import { useCurrentHospital } from '@/features/auth/useCurrentHospital';
import { useRouter } from '@/i18n/navigation';

import { HOME_BY_ROLE } from './nav';

/** /dashboard sends each person to the home page for their role (super admins: the platform). */
export function DashboardHome() {
  const { current } = useCurrentHospital();
  const { state } = useAuth();
  const superAdmin = state.status === 'authenticated' && state.profile.isSuperAdmin;
  const router = useRouter();
  useEffect(() => {
    if (current) router.replace(HOME_BY_ROLE[current.role]);
    else if (superAdmin) router.replace('/platform');
  }, [current, superAdmin, router]);
  return <LoadingState />;
}
