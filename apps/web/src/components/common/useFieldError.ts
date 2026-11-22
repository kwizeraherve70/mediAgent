'use client';

import { useTranslations } from 'next-intl';
import type { FieldError } from 'react-hook-form';

/**
 * Translates a react-hook-form + zod error into a user-facing message.
 * Zod's own messages are English, so they're never shown directly.
 */
export function useFieldError() {
  const t = useTranslations('validation');
  return (error: FieldError | undefined, overrides: Partial<Record<string, string>> = {}) => {
    if (!error) return undefined;
    const type = String(error.type);
    if (overrides[type]) return overrides[type];
    switch (type) {
      case 'too_small':
        return t('tooShort');
      case 'too_big':
        return t('tooLong');
      case 'invalid_type':
        return t('required');
      default:
        return t('invalid');
    }
  };
}
