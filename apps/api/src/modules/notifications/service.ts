import type { ListNotificationsQuery, NotificationDto } from '@mediagent/shared';
import { listNotificationsQuerySchema } from '@mediagent/shared';

import type { Clock } from '@/lib/clock';
import { AppError } from '@/lib/errors';
import type { Logger } from '@/lib/logger';
import type { AuditLogger } from '@/modules/audit/service';
import type { TenantContext } from '@/types/auth';

import type { NotificationQueue } from './queue';
import type { NotificationListRow, NotificationsRepo } from './repo';

export const toNotificationDto = (n: NotificationListRow): NotificationDto => ({
  id: n.id,
  appointmentId: n.appointmentId,
  appointmentStartsAt: n.appointment.startsAt.toISOString(),
  patientId: n.patientId,
  patientName: n.patient.fullName,
  kind: n.kind,
  status: n.status,
  channel: n.channel,
  recipient: n.recipient,
  scheduledFor: n.scheduledFor.toISOString(),
  sentAt: n.sentAt?.toISOString() ?? null,
  attempts: n.attempts,
  lastError: n.lastError,
  createdAt: n.createdAt.toISOString(),
});

const notFound = () => new AppError('NOTIFICATION_NOT_FOUND', 404, 'Notification not found');

/** The staff-facing notification log: what was sent to whom, what failed, and manual retry. */
export function createNotificationsService(deps: {
  repo: NotificationsRepo;
  queue: NotificationQueue;
  audit: AuditLogger;
  clock: Clock;
  logger: Logger;
}) {
  const { repo, queue, audit, clock, logger } = deps;

  return {
    async list(ctx: TenantContext, raw: ListNotificationsQuery): Promise<NotificationDto[]> {
      const query = listNotificationsQuerySchema.parse(raw);
      const rows = await repo.list(
        {
          hospitalId: ctx.hospitalId,
          ...(query.status && { status: query.status }),
          ...(query.appointmentId && { appointmentId: query.appointmentId }),
        },
        query.limit,
      );
      return rows.map(toNotificationDto);
    },

    /** Sends a FAILED message again (e.g. after the provider recovered, or a wrong number was fixed). */
    async retry(ctx: TenantContext, id: string): Promise<NotificationDto> {
      if (!(await repo.findInHospital(ctx.hospitalId, id))) throw notFound();
      if (!(await repo.resetFailed(ctx.hospitalId, id, clock()))) {
        throw new AppError('INVALID_TRANSITION', 409, 'Only a failed message can be sent again');
      }
      try {
        await queue.requeue(id);
      } catch (error) {
        // The dispatch sweep enqueues it once the queue is reachable again.
        logger.warn({ err: error, notificationId: id }, 'requeue failed; left for the sweep');
      }
      await audit.record({
        action: 'notification.retried',
        actorType: 'USER',
        actorId: ctx.actorId,
        hospitalId: ctx.hospitalId,
        entityType: 'notification',
        entityId: id,
      });
      const updated = await repo.findInHospital(ctx.hospitalId, id);
      if (!updated) throw notFound();
      return toNotificationDto(updated);
    },
  };
}

export type NotificationsService = ReturnType<typeof createNotificationsService>;
