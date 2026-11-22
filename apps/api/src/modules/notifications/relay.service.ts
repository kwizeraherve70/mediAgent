import type { PrismaClient } from '@mediagent/db';

import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';

import {
  APPOINTMENT_EVENT_TYPES,
  appointmentEventPayloadSchema,
  type AppointmentEventType,
} from './events';
import { planNotifications, REMINDER_KINDS } from './planner';
import type { NotificationQueue } from './queue';
import { createNotificationsRepo } from './repo';

const BATCH_SIZE = 100;
/** An event that keeps failing (e.g. a bug) is parked after this many tries instead of retried forever. */
const MAX_EVENT_ATTEMPTS = 10;

const isAppointmentEvent = (type: string): type is AppointmentEventType =>
  (APPOINTMENT_EVENT_TYPES as readonly string[]).includes(type);

/**
 * Outbox relay: turns committed booking events into notification rows (immediate messages and
 * scheduled reminders), then hands them to the queue. Each event is processed in its own
 * transaction with `FOR UPDATE SKIP LOCKED`, so several relays can run at once.
 */
export function createOutboxRelay(deps: {
  prisma: PrismaClient;
  queue: NotificationQueue;
  clock: Clock;
  logger: Logger;
}) {
  const { prisma, queue, clock, logger } = deps;
  const repo = createNotificationsRepo(prisma);

  async function processEvent(id: string) {
    return prisma.$transaction(async (tx) => {
      const txRepo = createNotificationsRepo(tx);
      const event = await txRepo.lockOutboxEvent(id);
      if (!event) return null; // processed already, or another relay holds it
      const now = clock();

      if (!isAppointmentEvent(event.type)) {
        await txRepo.markOutboxProcessed(id, now, `Unknown event type ${event.type}`);
        return null;
      }
      const payload = appointmentEventPayloadSchema.parse(event.payload);
      const appointment = await txRepo.findAppointment(event.hospital_id, payload.appointmentId);
      if (!appointment) {
        await txRepo.markOutboxProcessed(id, now, 'Appointment no longer exists');
        return null;
      }

      const plan = planNotifications(event.type, appointment, now, payload.previousAppointmentId);
      const cancelled = plan.cancelRemindersFor.length
        ? await txRepo.cancelQueuedReminders(plan.cancelRemindersFor, [...REMINDER_KINDS])
        : [];
      const created = await txRepo.createNotifications(
        plan.create.map((n) => ({
          hospitalId: appointment.hospitalId,
          appointmentId: appointment.id,
          patientId: appointment.patientId,
          kind: n.kind,
          scheduledFor: n.scheduledFor,
          dedupeKey: `${appointment.id}:${n.kind}`,
        })),
      );
      await txRepo.markOutboxProcessed(id, now);
      return { created, cancelled };
    });
  }

  /** Queue calls happen after commit and may fail (Redis down): the dispatch sweep covers them. */
  async function syncQueue(result: {
    created: { id: string; scheduledFor: Date }[];
    cancelled: string[];
  }) {
    try {
      await Promise.all([
        ...result.created.map((n) => queue.enqueue(n.id, n.scheduledFor)),
        ...result.cancelled.map((id) => queue.remove(id)),
      ]);
    } catch (error) {
      logger.warn({ err: error }, 'notification queue unavailable; the dispatch sweep will retry');
    }
  }

  return {
    /** Processes pending events (one batch). Returns how many were relayed. */
    async relayPending(): Promise<number> {
      let relayed = 0;
      for (const id of await repo.pendingOutboxIds(BATCH_SIZE)) {
        try {
          const result = await processEvent(id);
          if (result) {
            relayed += 1;
            await syncQueue(result);
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const event = await repo.recordOutboxFailure(id, message);
          logger.error({ err: error, outboxEventId: id }, 'outbox event failed');
          if (event.attempts >= MAX_EVENT_ATTEMPTS) {
            await repo.markOutboxProcessed(id, clock(), `Gave up: ${message}`.slice(0, 500));
          }
        }
      }
      return relayed;
    },
  };
}

export type OutboxRelay = ReturnType<typeof createOutboxRelay>;
