import type { PrismaClient } from '@mediagent/db';

import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';

import type { NotificationQueue } from './queue';
import { createNotificationsRepo } from './repo';

const DISPATCH_BATCH = 500;
const STUCK_AFTER_MS = 5 * 60_000;

/**
 * Safety net run on a timer. Re-enqueues every due QUEUED notification (a no-op when its job
 * exists), so messages survive a Redis flush or an enqueue that failed while Redis was down.
 * Also returns notifications stuck in SENDING by a crashed worker.
 */
export function createNotificationDispatcher(deps: {
  prisma: PrismaClient;
  queue: NotificationQueue;
  clock: Clock;
  logger: Logger;
}) {
  const repo = createNotificationsRepo(deps.prisma);

  return {
    async sweep(): Promise<{ released: number; dispatched: number }> {
      const now = deps.clock();
      const { count: released } = await repo.releaseStuck(new Date(now.getTime() - STUCK_AFTER_MS));
      const due = await repo.dueQueuedIds(now, DISPATCH_BATCH);
      await Promise.all(due.map((id) => deps.queue.enqueue(id, now)));
      if (released > 0) deps.logger.warn({ released }, 'released stuck notifications');
      return { released, dispatched: due.length };
    },
  };
}
