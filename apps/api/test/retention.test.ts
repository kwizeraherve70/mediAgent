import { emptyCheckpoint } from '@langchain/langgraph';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createCheckpointer, type Checkpointer } from '@/infra/checkpointer';
import { createRetentionService } from '@/modules/retention/service';

import { bookAs, bookingFixture, type BookingFixture } from './booking-helpers';
import { testPrisma } from './helpers';
import { testDatabaseUrl } from './setup/database-url';

const DAY = 86_400_000;

describe('data retention', () => {
  let checkpointer: Checkpointer;
  let f: BookingFixture;
  beforeAll(async () => {
    checkpointer = await createCheckpointer(testDatabaseUrl());
  });
  afterAll(async () => {
    await checkpointer.close();
  });
  beforeEach(async () => {
    f = await bookingFixture();
  });

  const ago = (days: number) => new Date(Date.now() - days * DAY);

  async function conversation(hospitalId: string, lastDaysAgo: number) {
    const c = await testPrisma.conversation.create({
      data: {
        hospitalId,
        channel: 'WEB',
        lastMessageAt: ago(lastDaysAgo),
        createdAt: ago(lastDaysAgo),
      },
    });
    await testPrisma.message.create({
      data: {
        hospitalId,
        conversationId: c.id,
        role: 'PATIENT',
        content: 'hello',
        createdAt: ago(lastDaysAgo),
      },
    });
    // The agent's saved state for this thread.
    await checkpointer.saver.put(
      { configurable: { thread_id: c.id, checkpoint_ns: '' } },
      emptyCheckpoint(),
      { source: 'input', step: -1, parents: {} } as never,
      {},
    );
    return c;
  }
  const checkpointsFor = async (threadId: string) =>
    Number(
      (
        await testPrisma.$queryRaw<{ n: bigint }[]>`
          SELECT count(*)::bigint AS n FROM langgraph.checkpoints WHERE thread_id = ${threadId}`
      )[0]?.n ?? 0,
    );

  it('deletes what is past each period, and nothing else', async () => {
    const old = await conversation(f.hospitalId, 400);
    const recent = await conversation(f.hospitalId, 10);
    // The other hospital keeps chats for 2 years.
    await testPrisma.hospital.update({
      where: { id: f.hospitalB.id },
      data: { chatRetentionDays: 730 },
    });
    const otherOld = await conversation(f.hospitalB.id, 400);

    const booked = await bookAs(f, f.at(3, '10:00'));
    const notification = (status: 'SENT' | 'QUEUED', key: string, daysAgo: number) =>
      testPrisma.notification.create({
        data: {
          hospitalId: f.hospitalId,
          appointmentId: booked.id,
          patientId: f.patient.id,
          kind: 'BOOKING_CONFIRMED',
          status,
          dedupeKey: key,
          scheduledFor: ago(daysAgo),
          createdAt: ago(daysAgo),
        },
      });
    await notification('SENT', 'old-sent', 400);
    await notification('QUEUED', 'old-queued', 400); // never dropped while waiting
    await testPrisma.auditLog.createMany({
      data: [
        { hospitalId: f.hospitalId, actorType: 'SYSTEM', action: 'old', createdAt: ago(800) },
        { hospitalId: f.hospitalId, actorType: 'SYSTEM', action: 'recent', createdAt: ago(100) },
      ],
    });
    await testPrisma.patientConsent.create({
      data: {
        hospitalId: f.hospitalId,
        patientId: f.patient.id,
        version: 'v-old',
        channel: 'WEB',
        createdAt: ago(1000),
      },
    });

    const service = createRetentionService({
      prisma: testPrisma,
      clock: () => new Date(),
      logger: pino({ level: 'silent' }),
    });
    const results = await service.apply();
    expect(results.find((r) => r.hospitalId === f.hospitalId)).toMatchObject({
      conversations: 1,
      notifications: 1,
      auditEntries: 1,
    });

    expect(await testPrisma.conversation.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await testPrisma.message.count({ where: { conversationId: old.id } })).toBe(0);
    expect(await checkpointsFor(old.id)).toBe(0);
    expect(await testPrisma.conversation.findUnique({ where: { id: recent.id } })).not.toBeNull();
    expect(await checkpointsFor(recent.id)).toBeGreaterThan(0);
    expect(await testPrisma.conversation.findUnique({ where: { id: otherOld.id } })).not.toBeNull();

    expect((await testPrisma.notification.findMany()).map((n) => n.dedupeKey).sort()).toEqual(
      expect.arrayContaining(['old-queued']),
    );
    expect(await testPrisma.notification.count({ where: { dedupeKey: 'old-sent' } })).toBe(0);
    expect(
      (await testPrisma.auditLog.findMany({ where: { action: { in: ['old', 'recent'] } } })).map(
        (a) => a.action,
      ),
    ).toEqual(['recent']);
    // Consent evidence and appointments are kept.
    expect(await testPrisma.patientConsent.count()).toBe(1);
    expect(await testPrisma.appointment.count({ where: { id: booked.id } })).toBe(1);

    // Running it again changes nothing.
    const again = await service.apply();
    expect(again.every((r) => r.conversations + r.notifications + r.auditEntries === 0)).toBe(true);
  });

  it('admins set the periods, never below 30 days', async () => {
    const path = f.base;
    await f.admin.patch(path, { chatRetentionDays: 10 }).expect(400);
    const res = await f.admin
      .patch(path, { chatRetentionDays: 90, auditRetentionDays: 1095 })
      .expect(200);
    expect(res.body).toMatchObject({
      chatRetentionDays: 90,
      notificationRetentionDays: 365,
      auditRetentionDays: 1095,
    });
    await f.reception.patch(path, { chatRetentionDays: 90 }).expect(403);
  });
});
