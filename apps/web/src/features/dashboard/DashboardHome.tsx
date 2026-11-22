'use client';

import { useEffect } from 'react';

import { LoadingState } from '@/components/common/States';
import { useCurrentHospital } from '@/features/auth/useCurrentHospital';
import { useRouter } from '@/i18n/navigation';

import { HOME_BY_ROLE } from './nav';

/** /dashboard sends each person to the home page for their role. */
export function DashboardHome() {
  const { current } = useCurrentHospital();
  const router = useRouter();
  useEffect(() => {
    if (current) router.replace(HOME_BY_ROLE[current.role]);
  }, [current, router]);
  return <LoadingState />;
}
