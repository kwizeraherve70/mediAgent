import type { PrismaClient } from '@mediagent/db';

import { DeliveryError, type Mailer } from '@/infra/messaging';
import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';
import { maskEmail } from '@/lib/mask';

import { isStillRelevant } from './planner';
import { createNotificationsRepo } from './repo';
import { formatWhen, renderNotification } from './templates';

/** Stable reasons stored in `lastError` for SKIPPED rows (the staff log translates them). */
export const SKIP_REASONS = { NOT_RELEVANT: 'NOT_RELEVANT', NO_EMAIL: 'NO_EMAIL' } as const;

/**
 * - SENT / SKIPPED / FAILED: final, nothing more to do.
 * - RETRY: the provider failed temporarily; the queue should try again later.
 * - NOT_CLAIMED: already handled elsewhere (sent, cancelled, or another worker has it).
 */
export type DeliveryOutcome = 'SENT' | 'SKIPPED' | 'FAILED' | 'RETRY' | 'NOT_CLAIMED';

/** Sends one notification. Called by the queue worker; safe to call more than once. */
export function createNotificationDelivery(deps: {
  prisma: PrismaClient;
  mailer: Mailer;
  clock: Clock;
  logger: Logger;
  webUrl: string;
}) {
  const { mailer, clock, logger, webUrl } = deps;
  const repo = createNotificationsRepo(deps.prisma);

  return {
    async deliver(id: string, options: { finalAttempt: boolean }): Promise<DeliveryOutcome> {
      if (!(await repo.claim(id, clock()))) return 'NOT_CLAIMED';
      const n = await repo.findForDelivery(id);
      if (!n) return 'NOT_CLAIMED';

      const now = clock();
      if (!isStillRelevant(n.kind, n.appointment, now)) {
        await repo.finish(id, 'SKIPPED', { lastError: SKIP_REASONS.NOT_RELEVANT });
        return 'SKIPPED';
      }

      const { patient, hospital, appointment } = n;
      // Notifications are email-only. A patient registered without an email gets none; the staff
      // log shows "No email" so reception can tell them in person.
      if (!patient.email) {
        await repo.finish(id, 'SKIPPED', { lastError: SKIP_REASONS.NO_EMAIL });
        return 'SKIPPED';
      }
      const email = patient.email;
      const locale = patient.locale;
      const channel = 'EMAIL' as const;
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
      const recipient = maskEmail(email);

      try {
        const receipt = await mailer.send({
          to: email,
          subject: message.subject,
          text: message.text,
        });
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
