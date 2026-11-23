import { beforeEach, describe, expect, it } from 'vitest';

import { deleteExpiredHolds } from '@/jobs/expire-holds';

import { bookAs, bookingFixture, type BookingFixture } from './booking-helpers';
import { asUser, loginPatient, testPrisma } from './helpers';

describe('availability API', () => {
  let f: BookingFixture;
  beforeEach(async () => {
    f = await bookingFixture();
  });

  it('lists a doctor’s slots for a local date range', async () => {
    const day = f.dayFromNow(1);
    const res = await f.reception.get(
      `${f.base}/availability?doctorId=${f.doctor.id}&from=${day}&to=${day}`,
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      doctorId: f.doctor.id,
      timezone: 'Africa/Kigali',
      slotMinutes: 30,
    });
    expect(res.body.slots).toHaveLength(18); // 08:00–17:00 in 30-minute slots
    expect(res.body.slots[0].startsAt).toBe(f.at(1, '08:00'));
  });

  it('lists slots across a department’s doctors', async () => {
    const department = await testPrisma.department.create({
      data: { hospitalId: f.hospitalId, name: 'Cardiology' },
    });
    await testPrisma.doctor.update({
      where: { id: f.doctor.id },
      data: { departmentId: department.id },
    });
    const day = f.dayFromNow(1);
    const res = await f.reception.get(
      `${f.base}/availability?departmentId=${department.id}&from=${day}&to=${day}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.doctors).toEqual([
      { doctorId: f.doctor.id, fullName: 'doctor', title: 'Cardiologist' },
    ]);
    expect(res.body.slots).toHaveLength(18);
  });

  it('is available to the hospital’s patients', async () => {
    const patient = asUser(
      f.ctx.app,
      (await loginPatient(f.ctx, 'hospital-a', 'p788100002@patient.test')).accessToken,
    );
    const day = f.dayFromNow(1);
    expect(
      (await patient.get(`${f.base}/availability?doctorId=${f.doctor.id}&from=${day}&to=${day}`))
        .status,
    ).toBe(200);
  });

  it('validates the query', async () => {
    const day = f.dayFromNow(1);
    expect((await f.reception.get(`${f.base}/availability?from=${day}&to=${day}`)).status).toBe(
      400,
    );
    expect(
      (
        await f.reception.get(
          `${f.base}/availability?doctorId=${f.doctor.id}&from=2030-01-01&to=2030-03-01`,
        )
      ).status,
    ).toBe(400); // more than 31 days
  });
});

describe('booking lifecycle', () => {
  let f: BookingFixture;
  beforeEach(async () => {
    f = await bookingFixture();
  });

  const hold = (startsAt: string, body: Record<string, unknown> = {}, client = f.reception) =>
    client.post(`${f.base}/appointments/holds`, {
      doctorId: f.doctor.id,
      startsAt,
      patientId: f.patient.id,
      ...body,
    });
  const slotsOn = async (days: number) => {
    const day = f.dayFromNow(days);
    return (
      await f.reception.get(`${f.base}/availability?doctorId=${f.doctor.id}&from=${day}&to=${day}`)
    ).body.slots as { startsAt: string }[];
  };

  it('holds a slot, hides it from availability, then confirms it', async () => {
    const res = await hold(f.at(1, '10:00'));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'HELD',
      startsAt: f.at(1, '10:00'),
      endsAt: f.at(1, '10:30'),
    });
    const expiresIn = new Date(res.body.holdExpiresAt).getTime() - f.ctx.clock.now().getTime();
    expect(expiresIn).toBeGreaterThan(4 * 60_000);
    expect(expiresIn).toBeLessThanOrEqual(5 * 60_000);

    expect((await slotsOn(1)).map((s) => s.startsAt)).not.toContain(f.at(1, '10:00'));

    const confirmed = await f.reception.post(`${f.base}/appointments/${res.body.id}/confirm`);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({
      status: 'CONFIRMED',
      holdExpiresAt: null,
      patientName: 'Peter Patient',
    });

    const events = await testPrisma.appointmentEvent.findMany({
      where: { appointmentId: res.body.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => [e.fromStatus, e.toStatus])).toEqual([
      [null, 'HELD'],
      ['HELD', 'CONFIRMED'],
    ]);
  });

  it('a patient books for themself and must give their name first', async () => {
    const session = await loginPatient(f.ctx, 'hospital-a', 'p788100003@patient.test');
    const patient = asUser(f.ctx.app, session.accessToken);
    const held = await hold(
      f.at(1, '09:00'),
      { patientId: undefined, channel: 'WEB_FORM' },
      patient,
    );
    expect(held.status).toBe(201);
    expect(held.body.patientId).toBe(session.patientId);

    const noName = await patient.post(`${f.base}/appointments/${held.body.id}/confirm`);
    expect(noName.status).toBe(422);
    expect(noName.body.error.code).toBe('PATIENT_PROFILE_INCOMPLETE');

    expect(
      (await patient.patch('/api/v1/auth/patient/me', { fullName: 'Alice Uwase' })).status,
    ).toBe(200);
    const ok = await patient.post(`${f.base}/appointments/${held.body.id}/confirm`);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('CONFIRMED');
  });

  it('a patient cannot book on someone else’s behalf', async () => {
    const other = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100099', fullName: 'Someone Else' },
    });
    const patient = asUser(
      f.ctx.app,
      (await loginPatient(f.ctx, 'hospital-a', 'p788100004@patient.test')).accessToken,
    );
    const res = await hold(f.at(1, '09:00'), { patientId: other.id }, patient);
    expect(res.status).toBe(201);
    expect(res.body.patientId).not.toBe(other.id); // ignored: the session decides who the patient is
  });

  it('staff must say who the patient is', async () => {
    const res = await hold(f.at(1, '09:00'), { patientId: undefined });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PATIENT_REQUIRED');
  });

  it('goes to PENDING when the doctor approves bookings; only staff can approve', async () => {
    await testPrisma.doctor.update({
      where: { id: f.doctor.id },
      data: { requiresApproval: true },
    });
    const session = await loginPatient(f.ctx, 'hospital-a', 'p788100005@patient.test');
    const patient = asUser(f.ctx.app, session.accessToken);
    await patient.patch('/api/v1/auth/patient/me', { fullName: 'Bob Patient' });
    const held = await hold(f.at(1, '11:00'), { patientId: undefined }, patient);
    const requested = await patient.post(`${f.base}/appointments/${held.body.id}/confirm`);
    expect(requested.body.status).toBe('PENDING');

    const selfApprove = await patient.patch(`${f.base}/appointments/${held.body.id}/status`, {
      status: 'CONFIRMED',
    });
    expect(selfApprove.status).toBe(403);

    const approved = await f.doctorClient.patch(`${f.base}/appointments/${held.body.id}/status`, {
      status: 'CONFIRMED',
    });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('CONFIRMED');
  });

  it('a doctor cannot act on a colleague’s appointments', async () => {
    const colleagueUser = await testPrisma.user.create({
      data: { email: 'colleague@a.test', fullName: 'Dr Colleague' },
    });
    await testPrisma.membership.create({
      data: { userId: colleagueUser.id, hospitalId: f.hospitalId, role: 'DOCTOR' },
    });
    const colleague = await testPrisma.doctor.create({
      data: {
        hospitalId: f.hospitalId,
        userId: colleagueUser.id,
        title: 'GP',
        minNoticeMinutes: 0,
        requiresApproval: true,
      },
    });
    await testPrisma.workingHours.createMany({
      data: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        hospitalId: f.hospitalId,
        doctorId: colleague.id,
        weekday,
        startMinute: 480,
        endMinute: 1020,
      })),
    });
    const held = await f.reception.post(`${f.base}/appointments/holds`, {
      doctorId: colleague.id,
      startsAt: f.at(1, '10:00'),
      patientId: f.patient.id,
    });
    expect(held.status).toBe(201);
    await f.reception.post(`${f.base}/appointments/${held.body.id}/confirm`);
    const res = await f.doctorClient.patch(`${f.base}/appointments/${held.body.id}/status`, {
      status: 'CONFIRMED',
    });
    expect(res.status).toBe(403);
  });

  it.each([
    ['not aligned to a slot', '10:10'],
    ['outside working hours', '18:00'],
    ['during the doctor’s off hours (before opening)', '07:30'],
  ])('refuses a time %s', async (_case, hhmm) => {
    const res = await hold(f.at(1, hhmm));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
  });

  it('refuses a time in the past and beyond the booking horizon', async () => {
    expect((await hold(f.at(-1, '10:00'))).status).toBe(409);
    expect((await hold(f.at(45, '10:00'))).status).toBe(409);
  });

  it('expired holds cannot be confirmed and free their slot immediately', async () => {
    const held = await hold(f.at(1, '10:00'));
    f.ctx.clock.advanceSeconds(6 * 60);

    expect((await slotsOn(1)).map((s) => s.startsAt)).toContain(f.at(1, '10:00'));
    const res = await f.reception.post(`${f.base}/appointments/${held.body.id}/confirm`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('HOLD_EXPIRED');

    // Someone else can take it straight away, even before the sweeper runs.
    const other = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100006', fullName: 'Other' },
    });
    expect((await hold(f.at(1, '10:00'), { patientId: other.id })).status).toBe(201);
  });

  it('the sweeper deletes expired holds', async () => {
    await hold(f.at(1, '10:00'));
    expect(await deleteExpiredHolds(testPrisma, new Date())).toBe(0);
    expect(await deleteExpiredHolds(testPrisma, new Date(Date.now() + 10 * 60_000))).toBe(1);
    expect(await testPrisma.appointment.count()).toBe(0);
  });

  it('a patient keeps one hold at a time — a new hold replaces the old one', async () => {
    const first = await hold(f.at(1, '10:00'));
    const second = await hold(f.at(1, '11:00'));
    expect(second.status).toBe(201);
    expect(await testPrisma.appointment.count({ where: { id: first.body.id } })).toBe(0);
  });

  it('releases a hold', async () => {
    const held = await hold(f.at(1, '10:00'));
    expect((await f.reception.delete(`${f.base}/appointments/${held.body.id}/hold`)).status).toBe(
      204,
    );
    expect((await slotsOn(1)).map((s) => s.startsAt)).toContain(f.at(1, '10:00'));
  });

  it('replays a hold with the same Idempotency-Key instead of creating another', async () => {
    const send = (patientId: string) =>
      f.reception
        .post(`${f.base}/appointments/holds`, {
          doctorId: f.doctor.id,
          startsAt: f.at(1, '10:00'),
          patientId,
        })
        .set('Idempotency-Key', 'key-abc-123456');
    const first = await send(f.patient.id);
    const replay = await send(f.patient.id);
    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);

    const other = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100007', fullName: 'Other' },
    });
    const reused = await send(other.id);
    expect(reused.status).toBe(409);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('enforces the daily cap', async () => {
    await testPrisma.doctor.update({ where: { id: f.doctor.id }, data: { maxDailyBookings: 2 } });
    await bookAs(f, f.at(1, '09:00'));
    const p2 = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100008', fullName: 'P2' },
    });
    await bookAs(f, f.at(1, '10:00'), p2.id);

    expect(await slotsOn(1)).toHaveLength(0);
    const p3 = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100009', fullName: 'P3' },
    });
    const res = await hold(f.at(1, '11:00'), { patientId: p3.id });
    expect(res.status).toBe(409);
    expect(await slotsOn(2)).toHaveLength(18); // the next day is unaffected
  });
});

describe('cancel, reschedule, attendance', () => {
  let f: BookingFixture;
  beforeEach(async () => {
    f = await bookingFixture();
  });

  it('a patient cancels outside the cutoff; inside it they must call, staff still can', async () => {
    const session = await loginPatient(f.ctx, 'hospital-a', 'p788100010@patient.test');
    const patient = asUser(f.ctx.app, session.accessToken);
    await patient.patch('/api/v1/auth/patient/me', { fullName: 'Carol Patient' });

    const tomorrow = await bookAs(f, f.at(1, '10:00'), session.patientId);
    const cancelled = await patient.post(`${f.base}/appointments/${tomorrow.id}/cancel`, {
      reason: 'Travelling',
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Travelling' });

    // Move the clock to 1 hour before a booking (cutoff is 120 minutes).
    const soon = await bookAs(f, f.at(2, '10:00'), session.patientId);
    f.ctx.clock.advanceSeconds(
      (new Date(soon.startsAt).getTime() - f.ctx.clock.now().getTime()) / 1000 - 3600,
    );
    const late = await patient.post(`${f.base}/appointments/${soon.id}/cancel`);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('CANCEL_CUTOFF_PASSED');

    expect((await f.reception.post(`${f.base}/appointments/${soon.id}/cancel`)).status).toBe(200);
  });

  it('cancelling frees the slot', async () => {
    const booked = await bookAs(f, f.at(1, '10:00'));
    await f.reception.post(`${f.base}/appointments/${booked.id}/cancel`);
    const p2 = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100011', fullName: 'P2' },
    });
    await bookAs(f, f.at(1, '10:00'), p2.id);
  });

  it('reschedules atomically: new booking linked to the old, old one cancelled', async () => {
    const booked = await bookAs(f, f.at(1, '10:00'));
    const res = await f.reception.post(`${f.base}/appointments/${booked.id}/reschedule`, {
      startsAt: f.at(1, '14:00'),
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'CONFIRMED',
      startsAt: f.at(1, '14:00'),
      rescheduledFromId: booked.id,
    });

    const old = await testPrisma.appointment.findUniqueOrThrow({ where: { id: booked.id } });
    expect(old.status).toBe('CANCELLED');
  });

  it('can move into an overlapping time of its own (the old slot is released in the same transaction)', async () => {
    await testPrisma.doctor.update({ where: { id: f.doctor.id }, data: { slotMinutes: 60 } });
    const booked = await bookAs(f, f.at(1, '10:00'));
    const res = await f.reception.post(`${f.base}/appointments/${booked.id}/reschedule`, {
      startsAt: f.at(1, '11:00'),
    });
    expect(res.status).toBe(200);
  });

  it('a failed reschedule changes nothing (rollback)', async () => {
    const booked = await bookAs(f, f.at(1, '10:00'));
    const p2 = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100012', fullName: 'P2' },
    });
    await bookAs(f, f.at(1, '14:00'), p2.id);

    const res = await f.reception.post(`${f.base}/appointments/${booked.id}/reschedule`, {
      startsAt: f.at(1, '14:00'),
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
    const old = await testPrisma.appointment.findUniqueOrThrow({ where: { id: booked.id } });
    expect(old.status).toBe('CONFIRMED');
    expect(await testPrisma.appointment.count()).toBe(2);
  });

  it('records attendance only after the start time, and final states stay final', async () => {
    const booked = await bookAs(f, f.at(1, '10:00'));
    const early = await f.doctorClient.patch(`${f.base}/appointments/${booked.id}/status`, {
      status: 'COMPLETED',
    });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('TOO_EARLY');

    f.ctx.clock.advanceSeconds(2 * 86_400);
    const done = await f.doctorClient.patch(`${f.base}/appointments/${booked.id}/status`, {
      status: 'COMPLETED',
    });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('COMPLETED');

    const again = await f.reception.post(`${f.base}/appointments/${booked.id}/cancel`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('lists: patients see their own, doctors see theirs, holds are hidden', async () => {
    const session = await loginPatient(f.ctx, 'hospital-a', 'p788100013@patient.test');
    const patient = asUser(f.ctx.app, session.accessToken);
    await patient.patch('/api/v1/auth/patient/me', { fullName: 'Dan Patient' });
    await bookAs(f, f.at(1, '09:00'));
    await bookAs(f, f.at(1, '10:00'), session.patientId);
    const p3 = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100014', fullName: 'P3' },
    });
    await f.reception.post(`${f.base}/appointments/holds`, {
      doctorId: f.doctor.id,
      startsAt: f.at(1, '11:00'),
      patientId: p3.id,
    });

    expect((await f.reception.get(`${f.base}/appointments`)).body.items).toHaveLength(2);
    expect((await f.reception.get(`${f.base}/appointments?status=HELD`)).body.items).toHaveLength(
      1,
    );
    expect((await f.doctorClient.get(`${f.base}/appointments`)).body.items).toHaveLength(2);

    const mine = (await patient.get(`${f.base}/appointments`)).body.items;
    expect(mine).toHaveLength(1);
    expect(mine[0].patientId).toBe(session.patientId);
  });

  it('a patient cannot see another patient’s appointment', async () => {
    const booked = await bookAs(f, f.at(1, '09:00'));
    const patient = asUser(
      f.ctx.app,
      (await loginPatient(f.ctx, 'hospital-a', 'p788100015@patient.test')).accessToken,
    );
    expect((await patient.get(`${f.base}/appointments/${booked.id}`)).status).toBe(404);
    expect((await patient.post(`${f.base}/appointments/${booked.id}/cancel`)).status).toBe(404);
  });
});

describe('schedule changes over existing bookings', () => {
  it('refuses time off and holidays that overlap bookings, listing them', async () => {
    const f = await bookingFixture();
    const booked = await bookAs(f, f.at(1, '10:00'));

    const block = await f.admin.post(`${f.base}/doctors/${f.doctor.id}/time-blocks`, {
      startsAt: f.at(1, '09:00'),
      endsAt: f.at(1, '12:00'),
      reason: 'Conference',
    });
    expect(block.status).toBe(409);
    expect(block.body.error.code).toBe('TIME_BLOCK_CONFLICT');
    expect(block.body.error.details.appointments[0].id).toBe(booked.id);

    const holiday = await f.admin.post(`${f.base}/holidays`, {
      date: f.dayFromNow(1),
      name: 'Surprise',
    });
    expect(holiday.status).toBe(409);
    expect(holiday.body.error.code).toBe('HOLIDAY_CONFLICT');

    // A free afternoon can still be blocked.
    expect(
      (
        await f.admin.post(`${f.base}/doctors/${f.doctor.id}/time-blocks`, {
          startsAt: f.at(1, '13:00'),
          endsAt: f.at(1, '15:00'),
        })
      ).status,
    ).toBe(201);
  });
});
