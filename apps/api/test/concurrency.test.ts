/**
 * Phase 3 "done when": 50 concurrent bookings for the same slot → exactly 1 success.
 * These tests fire real parallel requests at the API and the database.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { postgresCode } from '@/lib/db-errors';

import { bookAs, bookingFixture, type BookingFixture } from './booking-helpers';
import { testPrisma } from './helpers';

async function createPatients(f: BookingFixture, count: number) {
  await testPrisma.patient.createMany({
    data: Array.from({ length: count }, (_, i) => ({
      hospitalId: f.hospitalId,
      phoneE164: `+25078900${String(i).padStart(4, '0')}`,
      fullName: `Patient ${i}`,
    })),
  });
  return (
    await testPrisma.patient.findMany({
      where: { hospitalId: f.hospitalId, phoneE164: { startsWith: '+25078900' } },
      select: { id: true },
    })
  ).map((p) => p.id);
}

const tally = (statuses: number[]) =>
  statuses.reduce<Record<number, number>>((acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }), {});

describe('concurrency', () => {
  let f: BookingFixture;
  beforeEach(async () => {
    f = await bookingFixture();
  });

  it('50 parallel holds for the same slot: exactly one succeeds, the rest get SLOT_UNAVAILABLE', async () => {
    const patients = await createPatients(f, 50);
    const startsAt = f.at(1, '10:00');

    const responses = await Promise.all(
      patients.map((patientId) =>
        f.reception.post(`${f.base}/appointments/holds`, {
          doctorId: f.doctor.id,
          startsAt,
          patientId,
        }),
      ),
    );

    expect(tally(responses.map((r) => r.status))).toEqual({ 201: 1, 409: 49 });
    expect(
      responses
        .filter((r) => r.status === 409)
        .every((r) => r.body.error.code === 'SLOT_UNAVAILABLE'),
    ).toBe(true);
    expect(
      await testPrisma.appointment.count({
        where: { doctorId: f.doctor.id, startsAt: new Date(startsAt) },
      }),
    ).toBe(1);
  });

  it('the database alone rejects overlaps: 50 parallel raw inserts, bypassing the API and its lock', async () => {
    const patients = await createPatients(f, 50);
    const startsAt = new Date(f.at(1, '10:00'));
    const endsAt = new Date(f.at(1, '10:30'));

    const results = await Promise.allSettled(
      patients.map((patientId) =>
        testPrisma.appointment.create({
          data: {
            hospitalId: f.hospitalId,
            doctorId: f.doctor.id,
            patientId,
            startsAt,
            endsAt,
            status: 'CONFIRMED',
            channel: 'RECEPTION',
            createdByType: 'SYSTEM',
          },
        }),
      ),
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(49);
    // Racing inserts on an exclusion constraint end either with the overlap error or, when two
    // check each other's uncommitted rows, with Postgres breaking the deadlock. Both reject the row.
    const reasons = rejected.map((r) => postgresCode(r.reason));
    expect(reasons.every((code) => code === '23P01' || code === '40P01')).toBe(true);
    expect(await testPrisma.appointment.count({ where: { doctorId: f.doctor.id, startsAt } })).toBe(
      1,
    );
  });

  it('overlapping-but-not-identical times are also rejected by the database', async () => {
    const [p1, p2] = await createPatients(f, 2);
    const base = {
      hospitalId: f.hospitalId,
      doctorId: f.doctor.id,
      status: 'CONFIRMED' as const,
      channel: 'RECEPTION' as const,
      createdByType: 'SYSTEM' as const,
    };
    await testPrisma.appointment.create({
      data: {
        ...base,
        patientId: p1!,
        startsAt: new Date(f.at(1, '10:00')),
        endsAt: new Date(f.at(1, '11:00')),
      },
    });
    await expect(
      testPrisma.appointment.create({
        data: {
          ...base,
          patientId: p2!,
          startsAt: new Date(f.at(1, '10:30')),
          endsAt: new Date(f.at(1, '11:30')),
        },
      }),
    ).rejects.toThrow(/appointments_no_overlap/);
    // Cancelled appointments don't block the time.
    await testPrisma.appointment.updateMany({ data: { status: 'CANCELLED' } });
    await testPrisma.appointment.create({
      data: {
        ...base,
        patientId: p2!,
        startsAt: new Date(f.at(1, '10:30')),
        endsAt: new Date(f.at(1, '11:30')),
      },
    });
  });

  it('the daily cap holds under parallel load on different slots', async () => {
    await testPrisma.doctor.update({ where: { id: f.doctor.id }, data: { maxDailyBookings: 3 } });
    const patients = await createPatients(f, 18);
    const times = Array.from({ length: 18 }, (_, i) => {
      const minutes = 8 * 60 + i * 30;
      return f.at(
        1,
        `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
      );
    });

    const responses = await Promise.all(
      patients.map((patientId, i) =>
        f.reception.post(`${f.base}/appointments/holds`, {
          doctorId: f.doctor.id,
          startsAt: times[i],
          patientId,
        }),
      ),
    );

    expect(tally(responses.map((r) => r.status))).toEqual({ 201: 3, 409: 15 });
  });

  it('two parallel confirmations of one hold: exactly one wins', async () => {
    const held = await f.reception.post(`${f.base}/appointments/holds`, {
      doctorId: f.doctor.id,
      startsAt: f.at(1, '10:00'),
      patientId: f.patient.id,
    });
    const responses = await Promise.all([
      f.reception.post(`${f.base}/appointments/${held.body.id}/confirm`),
      f.reception.post(`${f.base}/appointments/${held.body.id}/confirm`),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const events = await testPrisma.appointmentEvent.count({
      where: { appointmentId: held.body.id, toStatus: 'CONFIRMED' },
    });
    expect(events).toBe(1);
  });

  it('two appointments rescheduling into the same free slot in parallel: exactly one moves', async () => {
    const [p1, p2] = await createPatients(f, 2);
    const a = await bookAs(f, f.at(1, '09:00'), p1);
    const b = await bookAs(f, f.at(1, '10:00'), p2);

    const responses = await Promise.all([
      f.reception.post(`${f.base}/appointments/${a.id}/reschedule`, { startsAt: f.at(1, '15:00') }),
      f.reception.post(`${f.base}/appointments/${b.id}/reschedule`, { startsAt: f.at(1, '15:00') }),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);

    // The loser kept its original booking.
    const active = await testPrisma.appointment.findMany({
      where: { status: 'CONFIRMED' },
      select: { startsAt: true },
      orderBy: { startsAt: 'asc' },
    });
    expect(active).toHaveLength(2);
    expect(active.map((x) => x.startsAt.toISOString())).toContain(f.at(1, '15:00'));
  });

  it('no request ever fails with a 500 under contention', async () => {
    const patients = await createPatients(f, 30);
    const responses = await Promise.all(
      patients.map((patientId, i) =>
        f.reception.post(`${f.base}/appointments/holds`, {
          doctorId: f.doctor.id,
          startsAt: f.at(1, i % 2 === 0 ? '10:00' : '10:30'),
          patientId,
        }),
      ),
    );
    expect(responses.some((r) => r.status >= 500)).toBe(false);
    expect(responses.filter((r) => r.status === 201)).toHaveLength(2);
  });
});
