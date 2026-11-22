import type { PrismaClient } from '@mediagent/db';

/**
 * Deletes holds whose time is up, freeing their slots. Returns how many were removed.
 * Housekeeping, not correctness: availability already ignores expired holds, and a new hold deletes
 * overlapping expired ones first. Runs from the maintenance sweep (`jobs/workers.ts`).
 */
export async function deleteExpiredHolds(prisma: PrismaClient, now: Date): Promise<number> {
  const { count } = await prisma.appointment.deleteMany({
    where: { status: 'HELD', holdExpiresAt: { lte: now } },
  });
  return count;
}
