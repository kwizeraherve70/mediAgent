import { Queue } from 'bullmq';

import type { Logger } from '@/lib/logger';
import type { NotificationQueue, OutboxSignal } from '@/modules/notifications/queue';

export const NOTIFICATIONS_QUEUE = 'notifications';
export const MAINTENANCE_QUEUE = 'maintenance';

/** Delivery attempts before a message is parked as FAILED (≈ 3 hours with the capped backoff). */
export const DELIVERY_ATTEMPTS = 12;

export interface QueueConnection {
  redisUrl: string;
  /** Namespaces every BullMQ key; tests use a unique one. */
  prefix: string;
}

export interface Queues {
  notifications: NotificationQueue;
  signalOutbox: OutboxSignal;
  /** For the worker process: registers the repeatable maintenance jobs. */
  maintenance: Queue;
  close(): Promise<void>;
}

/**
 * BullMQ producers. Their connection fails fast instead of queueing commands while Redis is down,
 * so a request that signals the outbox never hangs on Redis.
 */
export function createQueues(connection: QueueConnection, logger: Logger): Queues {
  const options = {
    connection: { url: connection.redisUrl, enableOfflineQueue: false, maxRetriesPerRequest: 1 },
    prefix: connection.prefix,
  };
  const notifications = new Queue(NOTIFICATIONS_QUEUE, {
    ...options,
    defaultJobOptions: {
      attempts: DELIVERY_ATTEMPTS,
      backoff: { type: 'custom' },
      removeOnComplete: true,
      // Exhausted jobs stay in the failed set (the dead-letter list) for 30 days.
      removeOnFail: { age: 30 * 24 * 3600 },
    },
  });
  const maintenance = new Queue(MAINTENANCE_QUEUE, {
    ...options,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: { count: 100 } },
  });
  for (const queue of [notifications, maintenance]) {
    queue.on('error', (error: Error) => logger.warn({ err: error }, `queue ${queue.name} error`));
  }

  const deliver = (notificationId: string, runAt: Date) =>
    notifications.add(
      'deliver',
      { notificationId },
      { jobId: notificationId, delay: Math.max(0, runAt.getTime() - Date.now()) },
    );

  return {
    notifications: {
      async enqueue(notificationId, runAt) {
        await deliver(notificationId, runAt);
      },
      async remove(notificationId) {
        await notifications.remove(notificationId);
      },
      async requeue(notificationId) {
        await notifications.remove(notificationId);
        await deliver(notificationId, new Date());
      },
    },
    signalOutbox: () => {
      // Deduplicated while one relay is waiting; the 15 s scheduler covers a lost signal.
      maintenance
        .add('relay', {}, { deduplication: { id: 'relay' } })
        .catch((error: unknown) => logger.warn({ err: error }, 'outbox signal not sent'));
    },
    maintenance,
    async close() {
      await Promise.allSettled([notifications.close(), maintenance.close()]);
    },
  };
}
