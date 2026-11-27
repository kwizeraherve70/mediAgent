import { UnrecoverableError, Worker, type Job } from 'bullmq';

import type { PrismaClient } from '@mediagent/db';

import {
  MAINTENANCE_QUEUE,
  NOTIFICATIONS_QUEUE,
  type QueueConnection,
  type Queues,
} from '@/infra/queues';
import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';
import type { BillingService } from '@/modules/billing/service';
import type { NotificationDelivery } from '@/modules/notifications/delivery.service';
import type { createNotificationDispatcher } from '@/modules/notifications/dispatch.service';
import type { OutboxRelay } from '@/modules/notifications/relay.service';
import type { RetentionService } from '@/modules/retention/service';

import { deleteExpiredHolds } from './expire-holds';

export interface WorkerDeps {
  connection: QueueConnection;
  queues: Queues;
  prisma: PrismaClient;
  relay: OutboxRelay;
  delivery: NotificationDelivery;
  dispatcher: ReturnType<typeof createNotificationDispatcher>;
  clock: Clock;
  logger: Logger;
  /** Retry delays double from this value, capped at 30 minutes. Tests shrink it. */
  backoffBaseMs?: number;
  /** Intervals of the repeatable jobs. Tests shrink them. */
  relayEveryMs?: number;
  sweepEveryMs?: number;
  /** Card subscription reconciliation and billing emails (Phase 12). */
  billing?: Pick<BillingService, 'reconcileSubscriptions' | 'sendNotices'>;
  /** Nightly data retention (Phase 11). */
  retention?: RetentionService;
}

const MAX_BACKOFF_MS = 30 * 60_000;

/** 30 s, 1 min, 2 min, … capped at 30 min. */
export function cappedBackoff(attemptsMade: number, baseMs: number): number {
  return Math.min(baseMs * 2 ** Math.max(0, attemptsMade - 1), MAX_BACKOFF_MS);
}

/**
 * Starts the background workers:
 * - `notifications`: one job per message (immediate or delayed until a reminder is due).
 * - `maintenance`: the outbox relay (on signal + every 15 s) and a 60 s sweep (expired holds,
 *   overdue or stuck notifications).
 * Returns a function that stops them.
 */
export async function startWorkers(deps: WorkerDeps): Promise<() => Promise<void>> {
  const { logger } = deps;
  // Workers block on Redis, so their connection retries forever rather than failing commands.
  const connection = { url: deps.connection.redisUrl, maxRetriesPerRequest: null };
  const baseMs = deps.backoffBaseMs ?? 30_000;

  const notificationsWorker = new Worker(
    NOTIFICATIONS_QUEUE,
    async (job: Job<{ notificationId: string }>) => {
      const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      const outcome = await deps.delivery.deliver(job.data.notificationId, { finalAttempt });
      if (outcome === 'RETRY') throw new Error('Provider unavailable; will retry');
      // Parked in the failed set, which is the dead-letter list; the row says FAILED.
      if (outcome === 'FAILED') throw new UnrecoverableError('Delivery failed permanently');
      return outcome;
    },
    {
      connection,
      prefix: deps.connection.prefix,
      concurrency: 5,
      settings: { backoffStrategy: (attemptsMade: number) => cappedBackoff(attemptsMade, baseMs) },
    },
  );

  const maintenanceWorker = new Worker(
    MAINTENANCE_QUEUE,
    async (job: Job) => {
      if (job.name === 'relay') return deps.relay.relayPending();
      if (job.name === 'retention') return deps.retention?.apply() ?? null;
      if (job.name === 'billing-sweep') return deps.billing?.reconcileSubscriptions() ?? null;
      if (job.name === 'billing-notices') return deps.billing?.sendNotices() ?? null;
      if (job.name === 'sweep') {
        const holds = await deleteExpiredHolds(deps.prisma, deps.clock());
        const notifications = await deps.dispatcher.sweep();
        if (holds > 0) logger.info({ count: holds }, 'expired holds removed');
        return { holds, ...notifications };
      }
      return null;
    },
    { connection, prefix: deps.connection.prefix, concurrency: 1 },
  );

  for (const worker of [notificationsWorker, maintenanceWorker]) {
    worker.on('error', (error: Error) =>
      logger.warn({ err: error }, `worker ${worker.name} error`),
    );
    worker.on('failed', (job, error) =>
      logger.warn(
        { jobId: job?.id, attempts: job?.attemptsMade, err: error.message },
        `${worker.name} job failed`,
      ),
    );
  }

  // The producer connection fails fast, so wait for it before registering the schedulers.
  await deps.queues.maintenance.waitUntilReady();
  await deps.queues.maintenance.upsertJobScheduler(
    'relay-outbox',
    { every: deps.relayEveryMs ?? 15_000 },
    { name: 'relay' },
  );
  if (deps.retention) {
    // Every night at 02:30 Kigali time, when clinics are quiet.
    await deps.queues.maintenance.upsertJobScheduler(
      'retention',
      { pattern: '30 2 * * *', tz: 'Africa/Kigali' },
      { name: 'retention' },
    );
  }
  if (deps.billing) {
    // Subscription changes a lost webhook did not bring; billing emails each morning.
    await deps.queues.maintenance.upsertJobScheduler(
      'billing-sweep',
      { every: 15 * 60_000 },
      { name: 'billing-sweep' },
    );
    await deps.queues.maintenance.upsertJobScheduler(
      'billing-notices',
      { pattern: '0 9 * * *', tz: 'Africa/Kigali' },
      { name: 'billing-notices' },
    );
  }
  await deps.queues.maintenance.upsertJobScheduler(
    'sweep',
    { every: deps.sweepEveryMs ?? 60_000 },
    { name: 'sweep' },
  );

  return async () => {
    await Promise.allSettled([notificationsWorker.close(), maintenanceWorker.close()]);
  };
}
