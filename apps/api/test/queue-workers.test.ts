import { randomUUID } from 'node:crypto';

import { Queue } from 'bullmq';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createQueues, MAINTENANCE_QUEUE, NOTIFICATIONS_QUEUE, type Queues } from '@/infra/queues';
import { startBackgroundJobs } from '@/jobs/background';
import { createOutboxRelay } from '@/modules/notifications/relay.service';

import { bookAs, bookingFixture, type BookingFixture } from './booking-helpers';
import { testPrisma } from './helpers';

/**
 * End to end through real BullMQ + Redis: the worker relays the outbox, retries while the SMS
 * provider is down, and delivers once it recovers — the Phase 5 "done when".
 */
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const logger = pino({ level: 'silent' });

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, ms = 12_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const confirmation = () =>
  testPrisma.notification.findFirst({ where: { kind: 'BOOKING_CONFIRMED' } });

describe('BullMQ workers', () => {
  let f: BookingFixture;
  let connection: { redisUrl: string; prefix: string };
  let queues: Queues;
  let stop: (() => Promise<void>) | undefined;

  const start = async () => {
    stop = await startBackgroundJobs({
      connection,
      queues,
      prisma: testPrisma,
      sms: f.ctx.sms,
      mailer: f.ctx.mailer,
      clock: f.ctx.clock.now,
      logger,
      webUrl: 'http://localhost:3000',
      tuning: { backoffBaseMs: 100, relayEveryMs: 300, sweepEveryMs: 300 },
    });
  };

  beforeEach(async () => {
    f = await bookingFixture();
    connection = { redisUrl, prefix: `test-${randomUUID()}` };
    queues = createQueues(connection, logger);
  });

  afterEach(async () => {
    await stop?.();
    stop = undefined;
    await queues.close();
    for (const name of [NOTIFICATIONS_QUEUE, MAINTENANCE_QUEUE]) {
      const queue = new Queue(name, { connection: { url: redisUrl }, prefix: connection.prefix });
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });

  it('retries while the SMS provider is down and delivers after recovery', async () => {
    await start();
    f.ctx.sms.failure = 'down';
    const booked = await bookAs(f, f.at(3, '10:00'));
    expect(booked.status).toBe('CONFIRMED'); // the outage never touches the booking

    await waitFor(confirmation, (n) => (n?.attempts ?? 0) >= 2 && n?.status === 'QUEUED');
    f.ctx.sms.failure = null;
    const sent = await waitFor(confirmation, (n) => n?.status === 'SENT');
    expect(sent?.attempts).toBeGreaterThanOrEqual(3);
    expect(f.ctx.sms.sent.map((m) => m.body).join('\n')).toContain('is confirmed');
  });

  it('recovers messages whose jobs were lost (the sweep re-enqueues them)', async () => {
    const booked = await bookAs(f, f.at(3, '10:00'));
    // Relay with a queue that drops everything, as if Redis had been flushed.
    const dropping = {
      enqueue: async () => undefined,
      remove: async () => undefined,
      requeue: async () => undefined,
    };
    await createOutboxRelay({
      prisma: testPrisma,
      queue: dropping,
      clock: f.ctx.clock.now,
      logger,
    }).relayPending();
    expect((await confirmation())?.status).toBe('QUEUED');

    await start();
    await waitFor(confirmation, (n) => n?.status === 'SENT');
    const reminders = await testPrisma.notification.findMany({
      where: { appointmentId: booked.id, kind: { in: ['REMINDER_24H', 'REMINDER_1H'] } },
    });
    expect(reminders.map((n) => n.status)).toEqual(['QUEUED', 'QUEUED']); // not due yet
  });
});
