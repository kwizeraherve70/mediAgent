/**
 * Port to the delivery queue (BullMQ in production, see `jobs/queues.ts`; fakes in tests).
 * Postgres holds the truth about every notification; the queue only decides *when* the worker runs,
 * so every call here is best effort and safe to repeat.
 */
export interface NotificationQueue {
  /** Runs delivery at `runAt`. A no-op if a job for this notification already exists. */
  enqueue(notificationId: string, runAt: Date): Promise<void>;
  /** Drops a scheduled delivery that is no longer needed. */
  remove(notificationId: string): Promise<void>;
  /** Replaces a finished (failed) job so the notification can run again. */
  requeue(notificationId: string): Promise<void>;
}

/** Asks the worker to relay the outbox now. Fire-and-forget: it must never block or fail a request. */
export type OutboxSignal = () => void;

export const noopOutboxSignal: OutboxSignal = () => undefined;
