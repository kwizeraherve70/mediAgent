'use client';

import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Headset,
  Lock,
  RotateCcw,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import type { InboxConversationDto, InboxMessageDto } from '@mediagent/shared';

import { ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { useNow } from '@/components/common/useNow';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { useAuth } from '@/features/auth/AuthProvider';
import { ChatComposer } from '@/features/chat/ChatComposer';
import { PatientPicker } from '@/features/patients/PatientPicker';
import { cn } from '@/lib/cn';
import { formatDateTime } from '@/lib/format';

import { useInboxAction, useInboxConversation, useLinkPatient, useSendStaffMessage } from './api';
import { ConversationBadges, conversationTitle } from './ConversationBadges';

interface InboxConversationProps {
  id: string;
  timeZone: string;
  /** Small screens: back to the list. */
  onBack: () => void;
}

/** One conversation: who, state and actions, the thread with its tool-call audit, the reply box. */
export function InboxConversation({ id, timeZone, onBack }: InboxConversationProps) {
  const t = useTranslations('inbox');
  const errorMessage = useErrorMessage();
  const { state: auth } = useAuth();
  const detail = useInboxConversation(id);
  const action = useInboxAction(id);
  const reply = useSendStaffMessage(id);
  const link = useLinkPatient(id);
  const [linking, setLinking] = useState(false);
  const me = auth.status === 'authenticated' ? auth.profile.id : null;
  const now = useNow();
  const locale = useLocale();

  const back = (
    <Button variant="ghost" size="sm" onClick={onBack} className="self-start lg:hidden">
      <ArrowLeft aria-hidden="true" className="size-4" />
      {t('backToList')}
    </Button>
  );

  if (detail.isPending) return <LoadingState />;
  if (detail.isError) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      </div>
    );
  }

  const { conversation: c, messages } = detail.data;
  const mine = c.state === 'HUMAN' && c.assignedTo?.id === me;
  const busy = action.isPending;
  // WhatsApp: free-form replies only within 24 h of the patient's last message.
  const windowClosesAt = c.replyWindowClosesAt ? new Date(c.replyWindowClosesAt) : null;
  const windowClosed = windowClosesAt !== null && windowClosesAt.getTime() <= now;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {back}
      <Card>
        <CardBody className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate font-display text-lg font-semibold">
                {conversationTitle(c, t)}
              </h2>
              <p className="text-sm text-ink-muted">
                {c.patient?.email && c.patient.name ? `${c.patient.email} · ` : ''}
                {c.contactPhone && conversationTitle(c, t) !== c.contactPhone
                  ? `${c.contactPhone} · `
                  : ''}
                {t('language', { language: t(`locales.${c.locale}`) })}
              </p>
            </div>
            <ConversationBadges conversation={c} />
          </div>
          <Actions conversation={c} mine={mine} busy={busy} onAction={action.mutate} />
          {c.state !== 'CLOSED' && (!c.patient || c.handoffReason === 'IDENTITY_UNCLEAR') && (
            <div className="flex flex-col items-start gap-1">
              <Button size="sm" variant="secondary" onClick={() => setLinking(true)}>
                <UserCheck aria-hidden="true" className="size-4" />
                {t('linkPatient')}
              </Button>
              <p className="text-xs text-ink-muted">{t('linkPatientHint')}</p>
            </div>
          )}
          {action.isError && <Alert tone="danger">{errorMessage(action.error)}</Alert>}
          {link.isError && <Alert tone="danger">{errorMessage(link.error)}</Alert>}
        </CardBody>
      </Card>

      <Dialog open={linking} onClose={() => setLinking(false)} title={t('linkPatientTitle')}>
        <PatientPicker
          onPick={(patient) => {
            setLinking(false);
            link.mutate(patient.id);
          }}
        />
      </Dialog>

      <Thread messages={messages} timeZone={timeZone} />

      {c.state === 'CLOSED' ? (
        <Alert tone="info">{t('closedNote')}</Alert>
      ) : mine && windowClosed ? (
        <Alert tone="info">{t('windowClosed')}</Alert>
      ) : mine ? (
        <div className="flex flex-col gap-2">
          {reply.isError && <Alert tone="danger">{errorMessage(reply.error)}</Alert>}
          {windowClosesAt && (
            <p className="text-sm text-ink-muted">
              {t('windowOpenUntil', {
                when: formatDateTime(c.replyWindowClosesAt!, locale, timeZone),
              })}
            </p>
          )}
          <ChatComposer
            id="staff-reply"
            label={t('replyLabel')}
            placeholder={t('replyPlaceholder')}
            disabled={reply.isPending}
            onSend={async (text) => {
              try {
                await reply.mutateAsync(text);
                return true;
              } catch {
                return false;
              }
            }}
          />
        </div>
      ) : (
        <p className="text-sm text-ink-muted">
          {c.channel === 'VOICE'
            ? t('voiceNote')
            : c.state === 'HUMAN'
              ? t('assignedNote')
              : t('aiNote')}
        </p>
      )}
    </div>
  );
}

function Actions({
  conversation: c,
  mine,
  busy,
  onAction,
}: {
  conversation: InboxConversationDto;
  mine: boolean;
  busy: boolean;
  onAction: (action: 'takeover' | 'handback' | 'close' | 'review') => void;
}) {
  const t = useTranslations('inbox');
  const needsReview = c.reviewFlag !== null && c.reviewedAt === null;
  if (c.state === 'CLOSED' && !needsReview) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {c.state === 'AI' && c.channel !== 'VOICE' && (
        <Button size="sm" loading={busy} onClick={() => onAction('takeover')}>
          <Headset aria-hidden="true" className="size-4" />
          {t('takeOver')}
        </Button>
      )}
      {c.state === 'HUMAN' && (
        <Button
          size="sm"
          variant={mine ? 'primary' : 'secondary'}
          loading={busy}
          onClick={() => onAction('handback')}
        >
          <RotateCcw aria-hidden="true" className="size-4" />
          {t('handBack')}
        </Button>
      )}
      {needsReview && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAction('review')}>
          <Check aria-hidden="true" className="size-4" />
          {t('markReviewed')}
        </Button>
      )}
      {c.state !== 'CLOSED' && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAction('close')}>
          <Lock aria-hidden="true" className="size-4" />
          {t('close')}
        </Button>
      )}
    </div>
  );
}

function Thread({ messages, timeZone }: { messages: InboxMessageDto[]; timeZone: string }) {
  const t = useTranslations('inbox');
  const locale = useLocale();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length]);

  if (messages.length === 0) return <p className="text-sm text-ink-muted">{t('noMessages')}</p>;

  return (
    <ol aria-label={t('threadLabel')} aria-live="polite" className="flex flex-col gap-3">
      {messages.map((m) => {
        const when = formatDateTime(m.createdAt, locale, timeZone);
        if (m.role === 'SYSTEM') {
          return (
            <li key={m.id} className="text-center text-xs text-ink-muted">
              {t(`events.${m.event as 'STAFF_JOINED' | 'STAFF_LEFT' | 'CLOSED' | 'CALL_ENDED'}`, {
                name: m.author?.name ?? t('roles.STAFF'),
              })}{' '}
              · {when}
            </li>
          );
        }
        const patient = m.role === 'PATIENT';
        const guardrail = m.role === 'ASSISTANT' && m.event;
        return (
          <li key={m.id} className={cn('flex flex-col', patient ? 'items-start' : 'items-end')}>
            <span className="mb-1 text-xs text-ink-muted">
              {m.role === 'STAFF' && m.author ? m.author.name : t(`roles.${m.role}`)} · {when}
            </span>
            <div
              className={cn(
                'max-w-[90%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap sm:max-w-[80%]',
                patient && 'rounded-bl-md border border-line bg-surface text-ink',
                m.role === 'ASSISTANT' && 'rounded-br-md bg-brand-50 text-ink',
                m.role === 'STAFF' && 'rounded-br-md bg-info/10 text-ink',
                guardrail && 'border-2 border-warning',
              )}
            >
              {guardrail && (
                <span className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-warning">
                  <AlertTriangle aria-hidden="true" className="size-3.5" />
                  {t(`flags.${m.event as 'EMERGENCY'}`)}
                </span>
              )}
              {m.content}
            </div>
            {m.deliveryError && (
              <span role="note" className="mt-1 max-w-[90%] text-xs text-danger sm:max-w-[80%]">
                {t('notDelivered', { error: m.deliveryError })}
              </span>
            )}
            {m.toolCalls.length > 0 && <ToolCalls calls={m.toolCalls} />}
          </li>
        );
      })}
      <div ref={end} />
    </ol>
  );
}

/** The audit of what the assistant did: each tool, whether it worked, and its arguments. */
function ToolCalls({ calls }: { calls: InboxMessageDto['toolCalls'] }) {
  const t = useTranslations('inbox');
  return (
    <details className="mt-1 max-w-[90%] text-xs sm:max-w-[80%]">
      <summary className="cursor-pointer text-ink-muted select-none hover:text-ink">
        <Wrench aria-hidden="true" className="mr-1 inline size-3.5" />
        {t('toolCalls', { count: calls.length })}
      </summary>
      <ul className="mt-1 flex flex-col gap-1 rounded-lg border border-line bg-surface p-2">
        {calls.map((call, index) => (
          <li key={index} className="flex min-w-0 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-1.5">
              <code className="font-mono font-medium">{call.name}</code>
              <span className={call.ok ? 'text-success' : 'text-danger'}>
                {call.ok ? t('toolOk') : t('toolFailed', { error: call.error ?? '' })}
              </span>
            </span>
            <code className="font-mono break-all text-ink-muted">{JSON.stringify(call.args)}</code>
          </li>
        ))}
      </ul>
    </details>
  );
}
