import type { PrismaClient } from '@mediagent/db';

import { DeliveryError, type Mailer, type SendReceipt } from '@/infra/messaging';
import type { WhatsAppSender } from '@/infra/whatsapp';
import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';
import { maskEmail, maskPhone } from '@/lib/mask';
import { createWhatsAppStatusesRepo } from '@/modules/whatsapp-statuses/repo';

import { isStillRelevant } from './planner';
import { createNotificationsRepo } from './repo';
import { formatWhen, renderNotification } from './templates';
import { whatsappTemplate } from './whatsapp-templates';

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
  /** WhatsApp templates for patients who use WhatsApp; email only without it. */
  whatsapp?: WhatsAppSender | null;
}) {
  const { mailer, clock, logger, webUrl } = deps;
  const repo = createNotificationsRepo(deps.prisma);
  const statuses = createWhatsAppStatusesRepo(deps.prisma);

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
      // WhatsApp (approved template) for patients who wrote to the hospital there and prefer it,
      // else email, else WhatsApp if that is the only way. With neither, the staff log shows
      // "No email" so reception can tell the patient in person.
      // Their number, else the WhatsApp user id reception linked (a username without a number).
      const whatsappTo =
        deps.whatsapp && hospital.whatsappPhoneNumberId && patient.whatsappOptInAt
          ? (patient.phoneE164 ?? patient.whatsappUserId)
          : null;
      const channel =
        whatsappTo && (patient.preferredChannel === 'WHATSAPP' || !patient.email)
          ? ('WHATSAPP' as const)
          : patient.email
            ? ('EMAIL' as const)
            : null;
      if (!channel) {
        await repo.finish(id, 'SKIPPED', { lastError: SKIP_REASONS.NO_EMAIL });
        return 'SKIPPED';
      }
      const locale = patient.locale;
      const when = formatWhen(appointment.startsAt, locale, hospital.timezone);
      const byHospital =
        n.kind === 'BOOKING_CANCELLED' &&
        (await repo.lastCancellationActor(n.appointmentId)) !== 'PATIENT';
      const awaitingApproval = appointment.status === 'PENDING';
      const message = renderNotification(n.kind, locale, {
        hospital: hospital.name,
        doctor: appointment.doctor.user.fullName,
        when,
        link: `${webUrl}/${locale}/h/${hospital.slug}/appointments`,
        byHospital,
        awaitingApproval,
      });
      const recipient = channel === 'WHATSAPP' ? maskPhone(whatsappTo!) : maskEmail(patient.email!);

      try {
        let receipt: SendReceipt;
        if (channel === 'WHATSAPP') {
          receipt = await deps.whatsapp!.sendTemplate({
            from: hospital.whatsappPhoneNumberId!,
            to: whatsappTo!,
            ...whatsappTemplate(
              n.kind,
              locale,
              { hospital: hospital.name, doctor: appointment.doctor.user.fullName, when },
              { byHospital, awaitingApproval },
            ),
          });
        } else {
          receipt = await mailer.send({
            to: patient.email!,
            subject: message.subject,
            text: message.text,
          });
        }
        // Meta may have reported a failure for this message before its id was known.
        const failed =
          channel === 'WHATSAPP' && receipt.providerMessageId
            ? await statuses.pop(receipt.providerMessageId)
            : null;
        await repo.finish(id, failed ? 'FAILED' : 'SENT', {
          channel,
          recipient,
          locale,
          sentAt: clock(),
          providerMessageId: receipt.providerMessageId,
          lastError: failed,
        });
        return failed ? 'FAILED' : 'SENT';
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
