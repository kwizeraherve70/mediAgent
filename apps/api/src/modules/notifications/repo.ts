import type { NotificationKind, NotificationStatus, Prisma, PrismaClient } from '@mediagent/db';

type Db = PrismaClient | Prisma.TransactionClient;

export interface OutboxRow {
  id: string;
  hospital_id: string;
  type: string;
  payload: unknown;
  attempts: number;
}

export const notificationListInclude = {
  patient: { select: { fullName: true } },
  appointment: { select: { startsAt: true } },
} as const;

export type NotificationListRow = Prisma.NotificationGetPayload<{
  include: typeof notificationListInclude;
}>;

export function createNotificationsRepo(db: Db) {
  return {
    // ---------- outbox ----------

    pendingOutboxIds: async (limit: number) =>
      (
        await db.outboxEvent.findMany({
          where: { processedAt: null },
          orderBy: { createdAt: 'asc' },
          take: limit,
          select: { id: true },
        })
      ).map((e) => e.id),

    /** Locks one unprocessed event; another relay running at the same time skips it. */
    async lockOutboxEvent(id: string): Promise<OutboxRow | null> {
      const rows = await db.$queryRaw<OutboxRow[]>`
        SELECT id, hospital_id, type, payload, attempts FROM outbox_events
        WHERE id = ${id}::uuid AND processed_at IS NULL
        FOR UPDATE SKIP LOCKED`;
      return rows[0] ?? null;
    },

    markOutboxProcessed: (id: string, now: Date, lastError: string | null = null) =>
      db.outboxEvent.update({ where: { id }, data: { processedAt: now, lastError } }),

    recordOutboxFailure: (id: string, error: string) =>
      db.outboxEvent.update({
        where: { id },
        data: { attempts: { increment: 1 }, lastError: error.slice(0, 500) },
      }),

    findOutboxEvent: (id: string) => db.outboxEvent.findUnique({ where: { id } }),

    findAppointment: (hospitalId: string, id: string) =>
      db.appointment.findFirst({
        where: { id, hospitalId },
        select: { id: true, hospitalId: true, patientId: true, status: true, startsAt: true },
      }),

    // ---------- notifications ----------

    /** Duplicates (same appointment + kind) are ignored, so relaying an event twice is harmless. */
    createNotifications: (data: Prisma.NotificationCreateManyInput[]) =>
      db.notification.createManyAndReturn({
        data,
        skipDuplicates: true,
        select: { id: true, scheduledFor: true },
      }),

    async cancelQueuedReminders(appointmentIds: string[], kinds: NotificationKind[]) {
      const where = {
        appointmentId: { in: appointmentIds },
        kind: { in: kinds },
        status: 'QUEUED' as const,
      };
      const ids = (await db.notification.findMany({ where, select: { id: true } })).map(
        (n) => n.id,
      );
      if (ids.length > 0) {
        await db.notification.updateMany({
          where: { id: { in: ids }, status: 'QUEUED' },
          data: { status: 'CANCELLED' },
        });
      }
      return ids;
    },

    /** Compare-and-set QUEUED → SENDING. False if another worker got it, or it was cancelled. */
    async claim(id: string, now: Date): Promise<boolean> {
      const { count } = await db.notification.updateMany({
        where: { id, status: 'QUEUED' },
        data: { status: 'SENDING', lockedAt: now, attempts: { increment: 1 } },
      });
      return count === 1;
    },

    /** A sent WhatsApp template that Meta later reported as failed. Returns rows changed. */
    failByProviderMessageId: async (providerMessageId: string, error: string) =>
      (
        await db.notification.updateMany({
          where: { providerMessageId, channel: 'WHATSAPP', status: 'SENT' },
          data: { status: 'FAILED', lastError: error.slice(0, 500) },
        })
      ).count,

    findForDelivery: (id: string) =>
      db.notification.findUnique({
        where: { id },
        include: {
          hospital: {
            select: { name: true, slug: true, timezone: true, whatsappPhoneNumberId: true },
          },
          patient: {
            select: {
              email: true,
              locale: true,
              phoneE164: true,
              preferredChannel: true,
              whatsappOptInAt: true,
              whatsappUserId: true,
            },
          },
          appointment: {
            select: {
              status: true,
              startsAt: true,
              doctor: { select: { user: { select: { fullName: true } } } },
            },
          },
        },
      }),

    /** Who made the appointment's latest cancellation (patient vs hospital) — chooses the wording. */
    lastCancellationActor: async (appointmentId: string) =>
      (
        await db.appointmentEvent.findFirst({
          where: { appointmentId, toStatus: 'CANCELLED' },
          orderBy: { createdAt: 'desc' },
          select: { actorType: true },
        })
      )?.actorType ?? null,

    finish: (
      id: string,
      status: NotificationStatus,
      data: Prisma.NotificationUncheckedUpdateInput,
    ) => db.notification.update({ where: { id }, data: { ...data, status, lockedAt: null } }),

    dueQueuedIds: async (now: Date, limit: number) =>
      (
        await db.notification.findMany({
          where: { status: 'QUEUED', scheduledFor: { lte: now } },
          orderBy: { scheduledFor: 'asc' },
          take: limit,
          select: { id: true },
        })
      ).map((n) => n.id),

    /** A worker that died mid-send leaves SENDING behind; put it back in the queue. */
    releaseStuck: (olderThan: Date) =>
      db.notification.updateMany({
        where: { status: 'SENDING', lockedAt: { lt: olderThan } },
        data: { status: 'QUEUED', lockedAt: null },
      }),

    // ---------- staff log ----------

    list: (where: Prisma.NotificationWhereInput, take: number) =>
      db.notification.findMany({
        where,
        include: notificationListInclude,
        orderBy: { createdAt: 'desc' },
        take,
      }),

    findInHospital: (hospitalId: string, id: string) =>
      db.notification.findFirst({ where: { id, hospitalId }, include: notificationListInclude }),

    /** FAILED → QUEUED for another round of attempts. */
    async resetFailed(hospitalId: string, id: string, now: Date): Promise<boolean> {
      const { count } = await db.notification.updateMany({
        where: { id, hospitalId, status: 'FAILED' },
        data: { status: 'QUEUED', attempts: 0, lastError: null, scheduledFor: now },
      });
      return count === 1;
    },
  };
}

export type NotificationsRepo = ReturnType<typeof createNotificationsRepo>;
