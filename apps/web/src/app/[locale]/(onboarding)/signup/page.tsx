import type { Locale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';

import { AuthCard } from '@/components/layout/AuthLayout';
import { SignupAside } from '@/features/auth/SignupAside';
import { SignupForm } from '@/features/auth/SignupForm';

/** Form first in the reading order; from `lg` the "what happens next" panel sits to its left. */
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  return (
    <div className="grid grid-cols-1 justify-items-center gap-12 lg:grid-cols-[minmax(0,1fr)_28rem] lg:items-start lg:justify-items-stretch lg:gap-16">
      <div className="w-full max-w-md lg:col-start-2 lg:row-start-1">
        <AuthCard>
          <SignupForm />
        </AuthCard>
      </div>
      <SignupAside className="w-full max-w-md lg:col-start-1 lg:row-start-1 lg:max-w-none lg:pt-2" />
    </div>
  );
}
