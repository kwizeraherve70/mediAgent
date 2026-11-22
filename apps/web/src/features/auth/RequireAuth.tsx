'use client';

import { useEffect, type ReactNode } from 'react';

import { LoadingState } from '@/components/common/States';
import { usePathname, useRouter } from '@/i18n/navigation';

import { useAuth } from './AuthProvider';

/** Renders children only for signed-in staff; otherwise sends them to /login and back afterwards. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (state.status === 'anonymous') {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [state.status, router, pathname]);

  if (state.status !== 'authenticated') {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <LoadingState />
      </div>
    );
  }
  return children;
}
