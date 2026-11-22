import type { Locale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';

import { LoginForm } from '@/features/auth/forms';

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string | string[] }>;
}

export default async function Page({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const value = (await searchParams).next;
  return <LoginForm next={typeof value === 'string' ? value : undefined} />;
}
