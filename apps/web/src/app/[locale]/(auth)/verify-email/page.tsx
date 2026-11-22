import type { Locale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';

import { VerifyEmailView } from '@/features/auth/forms';

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
}

export default async function Page({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const value = (await searchParams).token;
  return <VerifyEmailView token={typeof value === 'string' ? value : undefined} />;
}
