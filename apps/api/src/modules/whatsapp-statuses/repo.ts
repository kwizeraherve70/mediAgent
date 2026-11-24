import type { Prisma, PrismaClient } from '@mediagent/db';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * WhatsApp "failed" statuses for message ids not stored yet. Meta can report a failure a moment
 * before the send's response (with the id) is recorded; the failure waits here and is applied by
 * whoever stores the id (a chat line or a notification).
 */
export function createWhatsAppStatusesRepo(db: Db) {
  return {
    saveFailed: (externalId: string, error: string, at: Date) =>
      db.whatsAppFailedStatus.upsert({
        where: { externalId },
        create: { externalId, error: error.slice(0, 500), receivedAt: at },
        update: { error: error.slice(0, 500), receivedAt: at },
      }),

    /** Reads and removes the waiting failure for this id. */
    async pop(externalId: string): Promise<string | null> {
      const found = await db.whatsAppFailedStatus.findUnique({ where: { externalId } });
      if (!found) return null;
      await db.whatsAppFailedStatus.deleteMany({ where: { externalId } });
      return found.error;
    },

    /** Failures for ids nobody stored (another system's messages, very old ones). */
    prune: (olderThan: Date) =>
      db.whatsAppFailedStatus.deleteMany({ where: { receivedAt: { lt: olderThan } } }),
  };
}

export type WhatsAppStatusesRepo = ReturnType<typeof createWhatsAppStatusesRepo>;
