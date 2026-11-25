'use client';

import { Headset, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ConfirmBookingCard } from '@/components/common/ConfirmBookingCard';
import { LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button, buttonClasses } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { BookingSuccess } from '@/features/booking/BookingSuccess';
import { EmailSignIn } from '@/features/patient-session/EmailSignIn';
import { usePatientSession } from '@/features/patient-session/PatientSessionProvider';
import { Link } from '@/i18n/navigation';

import { ChatComposer } from './ChatComposer';
import { ChatThread } from './ChatThread';
import { HandoffBanner } from './HandoffBanner';
import { SlotChoices } from './SlotChoices';
import { useChat } from './useChat';

/** `/h/[slug]/chat`: the AI booking assistant for one hospital. */
export function ChatPage() {
  const t = useTranslations('chat');
  const errorMessage = useErrorMessage();
  const { hospital, state: session } = usePatientSession();
  const { state, send, startNew } = useChat(hospital.slug);
  const { conversation, ui } = state;
  const busy = state.status === 'sending';
  const closed = conversation?.state === 'CLOSED';

  const header = (
    <div>
      <h1 className="font-display text-2xl font-bold sm:text-3xl">{t('title')}</h1>
      <p className="mt-1 text-base text-ink-muted">{t('subtitle', { hospital: hospital.name })}</p>
    </div>
  );

  if (state.status === 'starting') {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <LoadingState />
      </div>
    );
  }

  if (state.status === 'paused') {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <Alert tone="info">
          {hospital.phone ? t('pausedCall', { phone: hospital.phone }) : t('paused')}
        </Alert>
        {hospital.phone && (
          <a href={`tel:${hospital.phone.replace(/\s/g, '')}`} className={buttonClasses('primary')}>
            {t('call')}
          </a>
        )}
      </div>
    );
  }

  if (state.status === 'unavailable' || !conversation) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <Alert tone={state.status === 'unavailable' ? 'info' : 'danger'}>
          {state.status === 'unavailable' ? t('unavailable') : errorMessage(state.error)}
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Link href={`/h/${hospital.slug}/book`} className={buttonClasses('primary')}>
            {t('bookInstead')}
          </Link>
          {state.status !== 'unavailable' && (
            <Button variant="secondary" onClick={() => void startNew()}>
              {t('tryAgain')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  const showSignIn = ui.needsVerification && session.status !== 'authenticated';

  return (
    <div className="flex flex-col gap-4">
      {header}
      <HandoffBanner conversation={conversation} />

      {state.messages.length === 0 && !state.pending && (
        <Card>
          <CardBody className="text-base text-ink-muted">{t('welcome')}</CardBody>
        </Card>
      )}

      <ChatThread
        messages={state.messages}
        pending={state.pending}
        progress={state.progress}
        thinking={busy && !state.pending}
        emergencyIds={state.emergencyIds}
      />

      {!busy && ui.slots && !ui.hold && !ui.booked && (
        <SlotChoices
          slots={ui.slots}
          disabled={busy}
          onPick={(slot) =>
            void send(
              slot.doctor
                ? t('pickSlot', { time: slot.local, doctor: slot.doctor })
                : t('pickSlotNoDoctor', { time: slot.local }),
            )
          }
        />
      )}

      {ui.hold && !ui.booked && (
        <ConfirmBookingCard
          hold={ui.hold}
          timeZone={hospital.timezone}
          confirming={busy}
          error={null}
          onConfirm={() => void send(t('confirmMessage'))}
          onChange={() => void send(t('changeMessage'))}
        />
      )}

      {ui.booked && (
        <BookingSuccess
          appointment={ui.booked}
          timeZone={hospital.timezone}
          onBookAnother={() => document.getElementById('chat-message')?.focus()}
        />
      )}

      {showSignIn && (
        <Card>
          <CardBody className="flex flex-col gap-3">
            <h2 className="font-display text-lg font-semibold">{t('signInTitle')}</h2>
            <p className="text-sm text-ink-muted">{t('signInHint')}</p>
            <EmailSignIn onSignedIn={() => void send(t('signedInMessage'))} />
          </CardBody>
        </Card>
      )}

      {state.error !== null && <Alert tone="danger">{errorMessage(state.error)}</Alert>}

      {closed ? (
        <div className="flex flex-col items-start gap-2">
          <Alert tone="info">{t('closed')}</Alert>
          <Button variant="secondary" onClick={() => void startNew()}>
            <RotateCcw aria-hidden="true" className="size-4" />
            {t('newChat')}
          </Button>
        </div>
      ) : (
        <>
          <ChatComposer disabled={busy} onSend={send} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void send(t('talkToPersonMessage'))}
            >
              <Headset aria-hidden="true" className="size-4" />
              {t('talkToPerson')}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void startNew()}>
              <RotateCcw aria-hidden="true" className="size-4" />
              {t('newChat')}
            </Button>
          </div>
        </>
      )}
      <p className="text-xs text-ink-muted">
        {t('disclaimer')}{' '}
        {t.rich('privacyLine', {
          link: (chunks) => (
            <Link href="/privacy" target="_blank" className="underline underline-offset-2">
              {chunks}
            </Link>
          ),
        })}
      </p>
    </div>
  );
}
