import type { PrismaClient } from '@mediagent/db';

import type { Logger } from '@/lib/logger';

/** Deletes holds whose time is up, freeing their slots. Returns how many were removed. */
export async function deleteExpiredHolds(prisma: PrismaClient, now: Date): Promise<number> {
  const { count } = await prisma.appointment.deleteMany({
    where: { status: 'HELD', holdExpiresAt: { lte: now } },
  });
  return count;
}

/**
 * Periodic sweeper. Expired holds already don't count as busy (availability ignores them, and a new
 * hold deletes overlapping expired ones first), so this is housekeeping, not correctness.
 * Phase 5 moves it onto a BullMQ repeatable job; until then it's a timer in the API process.
 */
export function startHoldSweeper(
  prisma: PrismaClient,
  logger: Logger,
  intervalMs = 60_000,
): () => void {
  const timer = setInterval(() => {
    deleteExpiredHolds(prisma, new Date())
      .then((count) => count > 0 && logger.info({ count }, 'expired holds removed'))
      .catch((error: unknown) => logger.error({ err: error }, 'hold sweeper failed'));
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
