'use client';

import { AlertTriangle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';

import type { ChatMessageDto } from '@mediagent/shared';

import { cn } from '@/lib/cn';

interface ChatThreadProps {
  messages: ChatMessageDto[];
  pending: string | null;
  /** Tool the assistant is running, or '' while it is thinking; null when idle. */
  progress: string | null;
  thinking: boolean;
  emergencyIds: string[];
}

/** The conversation: assistant on the left, patient on the right, newest announced politely. */
export function ChatThread({
  messages,
  pending,
  progress,
  thinking,
  emergencyIds,
}: ChatThreadProps) {
  const t = useTranslations('chat');
  const end = useRef<HTMLDivElement>(null);
  const count = messages.length + (pending ? 1 : 0);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' });
  }, [count, thinking]);

  const author = (role: ChatMessageDto['role']) =>
    role === 'PATIENT' ? t('you') : role === 'STAFF' ? t('staff') : t('assistant');

  return (
    <div className="flex flex-col gap-3">
      <ol aria-live="polite" aria-label={t('threadLabel')} className="flex flex-col gap-3">
        {messages.map((message) => {
          const mine = message.role === 'PATIENT';
          const emergency = emergencyIds.includes(message.id);
          return (
            <li key={message.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
              <div
                className={cn(
                  'max-w-[85%] rounded-2xl px-4 py-2.5 text-base whitespace-pre-wrap',
                  mine && 'rounded-br-md bg-brand-700 text-white',
                  !mine && !emergency && 'rounded-bl-md border border-line bg-surface text-ink',
                  emergency && 'rounded-bl-md border-2 border-danger bg-danger/5 text-ink',
                )}
              >
                <span className="sr-only">{author(message.role)}: </span>
                {emergency && (
                  <span className="mb-1 flex items-center gap-1.5 font-semibold text-danger">
                    <AlertTriangle aria-hidden="true" className="size-4" />
                    {t('emergencyLabel')}
                  </span>
                )}
                {message.content}
              </div>
            </li>
          );
        })}
        {pending && (
          <li className="flex justify-end">
            <div className="max-w-[85%] rounded-2xl rounded-br-md bg-brand-700/70 px-4 py-2.5 text-base whitespace-pre-wrap text-white">
              <span className="sr-only">{t('you')}: </span>
              {pending}
            </div>
          </li>
        )}
      </ol>
      {thinking && (
        <div role="status" className="flex items-center gap-2 text-sm text-ink-muted">
          <span aria-hidden="true" className="flex gap-1">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="size-1.5 rounded-full bg-ink-muted motion-safe:animate-bounce"
                style={{ animationDelay: `${i * 150}ms` }}
              />
            ))}
          </span>
          {progress && t.has(`progress.${progress}` as never)
            ? t(`progress.${progress}` as never)
            : t('thinking')}
        </div>
      )}
      <div ref={end} />
    </div>
  );
}
