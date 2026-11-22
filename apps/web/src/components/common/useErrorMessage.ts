'use client';

import { useTranslations } from 'next-intl';

import { ApiError } from '@/lib/api/client';

/** Maps API error codes to translated messages (`errors.<CODE>`), falling back to a generic one. */
export function useErrorMessage() {
  const t = useTranslations('errors');
  return (error: unknown): string => {
    if (error instanceof ApiError) {
      if (error.code === 'NETWORK') return t('network');
      if (t.has(error.code as never)) return t(error.code as never);
    }
    return t('generic');
  };
}
