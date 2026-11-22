import type { Locale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';

import { ForgotPasswordForm } from '@/features/auth/forms';

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  return <ForgotPasswordForm />;
}
