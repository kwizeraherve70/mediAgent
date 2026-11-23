import { pino } from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';

import { createNotificationDelivery } from '@/modules/notifications/delivery.service';
import { createNotificationDispatcher } from '@/modules/notifications/dispatch.service';
import { createOutboxRelay } from '@/modules/notifications/relay.service';

import { bookAs, bookingFixture, type BookingFixture } from './booking-helpers';
import { asUser, loginPatient, testPrisma } from './helpers';

const HOUR = 3600;

/** The notification pipeline wired to the fixture's fakes, run by hand instead of by BullMQ. */
function pipeline(f: BookingFixture) {
  const logger = pino({ level: 'silent' });
  const clock = f.ctx.clock.now;
  const relay = createOutboxRelay({ prisma: testPrisma, queue: f.ctx.queue, clock, logger });
  const delivery = createNotificationDelivery({
    prisma: testPrisma,
    mailer: f.ctx.mailer,
    clock,
    logger,
    webUrl: 'http://localhost:3000',
  });
  const dispatcher = createNotificationDispatcher({
    prisma: testPrisma,
    queue: f.ctx.queue,
    clock,
    logger,
  });

  /** What the workers do: relay the outbox, then deliver everything that is due. */
  async function runDue(options: { finalAttempt?: boolean } = {}) {
    await relay.relayPending();
    const due = await testPrisma.notification.findMany({
      where: { status: 'QUEUED', scheduledFor: { lte: clock() } },
      orderBy: { scheduledFor: 'asc' },
    });
    const outcomes = [];
    for (const n of due) {
      outcomes.push({
        kind: n.kind,
        outcome: await delivery.deliver(n.id, { finalAttempt: options.finalAttempt ?? false }),
      });
    }
    return outcomes;
  }

  return { relay, delivery, dispatcher, runDue };
}

const notificationsFor = (appointmentId: string) =>
  testPrisma.notification.findMany({ where: { appointmentId }, orderBy: { scheduledFor: 'asc' } });

describe('outbox', () => {
  let f: BookingFixture;
  beforeEach(async () => {
    f = await bookingFixture();
  });

  it('records the booking change in the same transaction and wakes the relay', async () => {
    const booked = await bookAs(f, f.at(3, '10:00'));
    const events = await testPrisma.outboxEvent.findMany();
    expect(events).toMatchObject([
      { type: 'appointment.confirmed', payload: { appointmentId: booked.id }, processedAt: null },
    ]);
    expect(f.ctx.outboxSignals()).toBe(1);
  });

  it('writes nothing when the change fails', async () => {
    const hold = await f.reception.post(`${f.base}/appointments/holds`, {
      doctorId: f.doctor.id,
      startsAt: f.at(3, '10:00'),
      patientId: f.patient.id,
      channel: 'RECEPTION',
    });
    f.ctx.clock.advanceSeconds(10 * 60); // the hold expires
    expect((await f.reception.post(`${f.base}/appointments/${hold.body.id}/confirm`)).status).toBe(
      409,
    );
    expect(await testPrisma.outboxEvent.count()).toBe(0);
  });
});

describe('notification pipeline', () => {
  let f: BookingFixture;
  let p: ReturnType<typeof pipeline>;
  beforeEach(async () => {
    f = await bookingFixture();
    p = pipeline(f);
  });

  it('sends a confirmation and schedules 24 h and 1 h reminders', async () => {
    const booked = await bookAs(f, f.at(3, '10:00'));
    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_CONFIRMED', outcome: 'SENT' }]);

    const startsAt = new Date(booked.startsAt).getTime();
    const rows = await notificationsFor(booked.id);
    expect(rows.map((n) => [n.kind, n.status])).toEqual([
      ['BOOKING_CONFIRMED', 'SENT'],
      ['REMINDER_24H', 'QUEUED'],
      ['REMINDER_1H', 'QUEUED'],
    ]);
    expect(rows[1]?.scheduledFor.getTime()).toBe(startsAt - 24 * HOUR * 1000);
    expect(rows[2]?.scheduledFor.getTime()).toBe(startsAt - HOUR * 1000);
    // Delayed jobs were handed to the queue for each message.
    expect(f.ctx.queue.enqueued.map((j) => j.id).sort()).toEqual(rows.map((n) => n.id).sort());

    const email = f.ctx.mailer.sent.at(-1);
    expect(email?.to).toBe('peter@patient.test');
    expect(email?.subject).toContain('Hospital A');
    expect(email?.text).toContain('doctor');
    expect(email?.text).toContain('10:00');
    expect(email?.text).toContain('http://localhost:3000/en/h/hospital-a/appointments');
    expect(rows[0]).toMatchObject({
      channel: 'EMAIL',
      recipient: 'p***@patient.test',
      locale: 'en',
      attempts: 1,
      providerMessageId: expect.any(String),
    });
  });

  it('is idempotent when an event is relayed twice', async () => {
    const booked = await bookAs(f, f.at(3, '10:00'));
    await p.relay.relayPending();
    await testPrisma.outboxEvent.create({
      data: {
        hospitalId: f.hospitalId,
        type: 'appointment.confirmed',
        payload: { appointmentId: booked.id },
      },
    });
    await p.relay.relayPending();
    expect(await testPrisma.notification.count()).toBe(3);
  });

  it('keeps bookings working while the email server is down, and sends after recovery', async () => {
    f.ctx.mailer.failure = 'down';
    const booked = await bookAs(f, f.at(3, '10:00'));
    expect(booked.status).toBe('CONFIRMED');

    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_CONFIRMED', outcome: 'RETRY' }]);
    const [pending] = await notificationsFor(booked.id);
    expect(pending).toMatchObject({ status: 'QUEUED', attempts: 1, lastError: expect.any(String) });

    f.ctx.mailer.failure = null;
    f.ctx.clock.advanceSeconds(60);
    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_CONFIRMED', outcome: 'SENT' }]);
    expect((await notificationsFor(booked.id))[0]).toMatchObject({ status: 'SENT', attempts: 2 });
  });

  it('still sends a reminder that fell due during an outage', async () => {
    const booked = await bookAs(f, f.at(3, '10:00'));
    await p.runDue();
    const startsAt = new Date(booked.startsAt).getTime();

    f.ctx.mailer.failure = 'down';
    f.ctx.clock.advanceSeconds((startsAt - f.ctx.clock.now().getTime()) / 1000 - 24 * HOUR + 60);
    expect(await p.runDue()).toEqual([{ kind: 'REMINDER_24H', outcome: 'RETRY' }]);

    f.ctx.clock.advanceSeconds(2 * HOUR);
    f.ctx.mailer.failure = null;
    expect(await p.runDue()).toEqual([{ kind: 'REMINDER_24H', outcome: 'SENT' }]);
    expect(f.ctx.mailer.sent.at(-1)?.text).toContain('reminder');

    f.ctx.clock.advanceSeconds(21 * HOUR);
    expect(await p.runDue()).toEqual([{ kind: 'REMINDER_1H', outcome: 'SENT' }]);
    expect(f.ctx.mailer.sent.at(-1)?.text).toContain('starts soon');
  });

  it('skips a message that is no longer relevant when it finally goes out', async () => {
    const booked = await bookAs(f, f.at(1, '10:00'));
    await p.relay.relayPending();
    // The provider stays down until the appointment has started.
    f.ctx.mailer.failure = 'down';
    f.ctx.clock.advanceSeconds(3 * 86_400);
    f.ctx.mailer.failure = null;
    const outcomes = await p.runDue();
    expect(outcomes.every((o) => o.outcome === 'SKIPPED')).toBe(true);
    expect(f.ctx.mailer.sent).toHaveLength(0);
    expect((await notificationsFor(booked.id)).every((n) => n.status === 'SKIPPED')).toBe(true);
  });

  it('parks a message as FAILED on the last attempt or when the provider rejects it', async () => {
    const booked = await bookAs(f, f.at(3, '10:00'));
    f.ctx.mailer.failure = 'down';
    expect(await p.runDue({ finalAttempt: true })).toEqual([
      { kind: 'BOOKING_CONFIRMED', outcome: 'FAILED' },
    ]);

    const other = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, email: 'other@patient.test', fullName: 'Other Patient' },
    });
    await bookAs(f, f.at(4, '10:00'), other.id);
    f.ctx.mailer.failure = 'reject';
    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_CONFIRMED', outcome: 'FAILED' }]);
    expect((await notificationsFor(booked.id))[0]?.status).toBe('FAILED');
  });

  it('cancels queued reminders and tells the patient who cancelled', async () => {
    const booked = await bookAs(f, f.at(3, '10:00'));
    await p.runDue();
    const patient = asUser(
      f.ctx.app,
      (await loginPatient(f.ctx, 'hospital-a', 'peter@patient.test')).accessToken,
    );
    expect(
      (await patient.post(`${f.base}/appointments/${booked.id}/cancel`, { reason: 'Better' }))
        .status,
    ).toBe(200);
    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_CANCELLED', outcome: 'SENT' }]);
    expect(f.ctx.mailer.sent.at(-1)?.text).toMatch(/is cancelled\.$/);

    const rows = await notificationsFor(booked.id);
    const reminders = rows.filter((n) => n.kind.startsWith('REMINDER'));
    expect(reminders.map((n) => n.status)).toEqual(['CANCELLED', 'CANCELLED']);
    expect(f.ctx.queue.removed.sort()).toEqual(reminders.map((n) => n.id).sort());

    // A reminder job that runs anyway (e.g. its removal failed) is not claimed.
    expect(await p.delivery.deliver(reminders[0]!.id, { finalAttempt: false })).toBe('NOT_CLAIMED');

    // When the hospital cancels, the wording apologises and offers another time.
    const second = await bookAs(f, f.at(4, '10:00'));
    await p.runDue();
    await f.reception.post(`${f.base}/appointments/${second.id}/cancel`, { reason: 'Doctor away' });
    await p.runDue();
    expect(f.ctx.mailer.sent.at(-1)?.text).toContain('We are sorry');
    expect(f.ctx.mailer.sent.at(-1)?.text).not.toContain('Doctor away');
  });

  it('moves reminders to the new time on reschedule', async () => {
    const booked = await bookAs(f, f.at(3, '10:00'));
    await p.runDue();
    const moved = await f.reception.post(`${f.base}/appointments/${booked.id}/reschedule`, {
      startsAt: f.at(5, '11:00'),
    });
    expect(moved.status).toBe(200);
    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_RESCHEDULED', outcome: 'SENT' }]);
    expect(f.ctx.mailer.sent.at(-1)?.text).toContain('11:00');

    expect(
      (await notificationsFor(booked.id))
        .filter((n) => n.kind.startsWith('REMINDER'))
        .map((n) => n.status),
    ).toEqual(['CANCELLED', 'CANCELLED']);
    expect((await notificationsFor(moved.body.id)).map((n) => [n.kind, n.status])).toEqual([
      ['BOOKING_RESCHEDULED', 'SENT'],
      ['REMINDER_24H', 'QUEUED'],
      ['REMINDER_1H', 'QUEUED'],
    ]);
  });

  it('follows the approval flow: requested, then approved with reminders, or declined', async () => {
    await testPrisma.doctor.update({
      where: { id: f.doctor.id },
      data: { requiresApproval: true },
    });
    const requested = await bookAs(f, f.at(3, '10:00'));
    expect(requested.status).toBe('PENDING');
    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_REQUESTED', outcome: 'SENT' }]);

    await f.doctorClient.patch(`${f.base}/appointments/${requested.id}/status`, {
      status: 'CONFIRMED',
    });
    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_APPROVED', outcome: 'SENT' }]);
    expect((await notificationsFor(requested.id)).map((n) => n.kind)).toContain('REMINDER_1H');

    const other = await bookAs(f, f.at(4, '10:00'));
    await p.runDue();
    await f.doctorClient.patch(`${f.base}/appointments/${other.id}/status`, {
      status: 'CANCELLED',
      note: 'Fully booked',
    });
    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_DECLINED', outcome: 'SENT' }]);
  });

  it("writes in the patient's language", async () => {
    await testPrisma.patient.update({ where: { id: f.patient.id }, data: { locale: 'rw' } });
    await bookAs(f, f.at(3, '10:00'));
    await p.runDue();
    const email = f.ctx.mailer.sent.at(-1);
    expect(email?.subject).toContain('Gahunda');
    expect(email?.text).toContain('/rw/h/hospital-a/appointments');
    expect(await testPrisma.notification.findFirst({ where: { status: 'SENT' } })).toMatchObject({
      locale: 'rw',
    });
  });

  it('books a patient without an email but sends nothing, recording why', async () => {
    const walkIn = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100077', fullName: 'Walk In' },
    });
    const booked = await bookAs(f, f.at(3, '10:00'), walkIn.id);
    expect(booked.status).toBe('CONFIRMED');
    expect(await p.runDue()).toEqual([{ kind: 'BOOKING_CONFIRMED', outcome: 'SKIPPED' }]);
    expect(f.ctx.mailer.sent).toHaveLength(0);
    expect((await notificationsFor(booked.id))[0]).toMatchObject({
      status: 'SKIPPED',
      lastError: 'NO_EMAIL',
    });
  });

  it('re-enqueues due messages and releases stuck ones (recovery after a Redis loss)', async () => {
    await bookAs(f, f.at(3, '10:00'));
    await p.relay.relayPending();
    f.ctx.queue.enqueued.length = 0; // pretend Redis lost every job

    const swept = await p.dispatcher.sweep();
    expect(swept.dispatched).toBe(1); // the confirmation is due; reminders are not yet
    expect(f.ctx.queue.enqueued).toHaveLength(1);

    const confirmation = await testPrisma.notification.findFirstOrThrow({
      where: { kind: 'BOOKING_CONFIRMED' },
    });
    await testPrisma.notification.update({
      where: { id: confirmation.id },
      data: { status: 'SENDING', lockedAt: new Date(f.ctx.clock.now().getTime() - 10 * 60_000) },
    });
    expect((await p.dispatcher.sweep()).released).toBe(1);
    expect(await p.delivery.deliver(confirmation.id, { finalAttempt: false })).toBe('SENT');
  });
});

describe('notification log API', () => {
  let f: BookingFixture;
  let p: ReturnType<typeof pipeline>;
  beforeEach(async () => {
    f = await bookingFixture();
    p = pipeline(f);
  });

  it('lists messages for reception and admins with masked recipients', async () => {
    await bookAs(f, f.at(3, '10:00'));
    await p.runDue();
    const res = await f.reception.get(`${f.base}/notifications`);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(3);
    expect(
      res.body.items.find((n: { kind: string }) => n.kind === 'BOOKING_CONFIRMED'),
    ).toMatchObject({
      status: 'SENT',
      channel: 'EMAIL',
      recipient: 'p***@patient.test',
      patientName: 'Peter Patient',
    });
    expect(JSON.stringify(res.body)).not.toContain('peter@patient.test');

    const failedOnly = await f.admin.get(`${f.base}/notifications?status=FAILED`);
    expect(failedOnly.body.items).toEqual([]);
    expect((await f.doctorClient.get(`${f.base}/notifications`)).status).toBe(403);
  });

  it('sends a failed message again on request', async () => {
    await bookAs(f, f.at(3, '10:00'));
    f.ctx.mailer.failure = 'reject';
    await p.runDue();
    const failed = await testPrisma.notification.findFirstOrThrow({ where: { status: 'FAILED' } });

    const retried = await f.reception.post(`${f.base}/notifications/${failed.id}/retry`);
    expect(retried.status).toBe(200);
    expect(retried.body).toMatchObject({ status: 'QUEUED', attempts: 0, lastError: null });
    expect(f.ctx.queue.requeued).toEqual([failed.id]);

    f.ctx.mailer.failure = null;
    expect(await p.delivery.deliver(failed.id, { finalAttempt: false })).toBe('SENT');
    expect((await f.reception.post(`${f.base}/notifications/${failed.id}/retry`)).status).toBe(409);
    expect(await testPrisma.auditLog.count({ where: { action: 'notification.retried' } })).toBe(1);
  });
});
