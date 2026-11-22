import type { ContactChannel, PrismaClient } from '@mediagent/db';

import { DeliveryError, type Mailer, type SmsSender } from '@/infra/messaging';
import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';
import { maskEmail, maskPhone } from '@/lib/mask';

import { isStillRelevant } from './planner';
import { createNotificationsRepo } from './repo';
import { formatWhen, renderNotification } from './templates';

/**
 * - SENT / SKIPPED / FAILED: final, nothing more to do.
 * - RETRY: the provider failed temporarily; the queue should try again later.
 * - NOT_CLAIMED: already handled elsewhere (sent, cancelled, or another worker has it).
 */
export type DeliveryOutcome = 'SENT' | 'SKIPPED' | 'FAILED' | 'RETRY' | 'NOT_CLAIMED';

/** Sends one notification. Called by the queue worker; safe to call more than once. */
export function createNotificationDelivery(deps: {
  prisma: PrismaClient;
  sms: SmsSender;
  mailer: Mailer;
  clock: Clock;
  logger: Logger;
  webUrl: string;
}) {
  const { sms, mailer, clock, logger, webUrl } = deps;
  const repo = createNotificationsRepo(deps.prisma);

  return {
    async deliver(id: string, options: { finalAttempt: boolean }): Promise<DeliveryOutcome> {
      if (!(await repo.claim(id, clock()))) return 'NOT_CLAIMED';
      const n = await repo.findForDelivery(id);
      if (!n) return 'NOT_CLAIMED';

      const now = clock();
      if (!isStillRelevant(n.kind, n.appointment, now)) {
        await repo.finish(id, 'SKIPPED', { lastError: 'No longer relevant at send time' });
        return 'SKIPPED';
      }

      const { patient, hospital, appointment } = n;
      const locale = patient.locale;
      // WhatsApp arrives in Phase 8; until then those patients get SMS.
      const channel: ContactChannel =
        patient.preferredChannel === 'EMAIL' && patient.email ? 'EMAIL' : 'SMS';
      const message = renderNotification(n.kind, locale, {
        hospital: hospital.name,
        doctor: appointment.doctor.user.fullName,
        when: formatWhen(appointment.startsAt, locale, hospital.timezone),
        link: `${webUrl}/${locale}/h/${hospital.slug}/appointments`,
        byHospital:
          n.kind === 'BOOKING_CANCELLED' &&
          (await repo.lastCancellationActor(n.appointmentId)) !== 'PATIENT',
        awaitingApproval: appointment.status === 'PENDING',
      });
      const recipient =
        channel === 'EMAIL' && patient.email
          ? maskEmail(patient.email)
          : maskPhone(patient.phoneE164);

      try {
        const receipt =
          channel === 'EMAIL' && patient.email
            ? await mailer.send({ to: patient.email, subject: message.subject, text: message.text })
            : await sms.send(patient.phoneE164, message.text);
        await repo.finish(id, 'SENT', {
          channel,
          recipient,
          locale,
          sentAt: clock(),
          providerMessageId: receipt.providerMessageId,
          lastError: null,
        });
        return 'SENT';
      } catch (error) {
        const permanent = error instanceof DeliveryError && error.permanent;
        const lastError = (error instanceof Error ? error.message : String(error)).slice(0, 500);
        const outcome = permanent || options.finalAttempt ? 'FAILED' : 'RETRY';
        await repo.finish(id, outcome === 'FAILED' ? 'FAILED' : 'QUEUED', {
          channel,
          recipient,
          locale,
          lastError,
        });
        logger.warn(
          { notificationId: id, kind: n.kind, channel, recipient, outcome, err: lastError },
          'notification delivery failed',
        );
        return outcome;
      }
    },
  };
}

export type NotificationDelivery = ReturnType<typeof createNotificationDelivery>;
