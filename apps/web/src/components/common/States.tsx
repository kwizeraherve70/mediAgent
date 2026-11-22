'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';

import { useErrorMessage } from './useErrorMessage';

export function LoadingState() {
  const t = useTranslations('common.states');
  return (
    <div role="status" className="flex items-center gap-2 py-10 text-ink-muted">
      <Spinner />
      <span>{t('loading')}</span>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useTranslations('common');
  const message = useErrorMessage();
  return (
    <div className="flex flex-col items-start gap-3 py-6">
      <Alert tone="danger">{message(error)}</Alert>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t('actions.retry')}
        </Button>
      )}
    </div>
  );
}

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-ink-muted">
      <p>{children}</p>
      {action}
    </div>
  );
}
