import { beforeEach, describe, expect, it } from 'vitest';

import type { BookingChannel, AppointmentStatus } from '@mediagent/db';
import type { ReportDto } from '@mediagent/shared';

import { localToUtc } from '@/lib/time';

import { bookingFixture, TZ, type BookingFixture } from './booking-helpers';
import { asUser, loginStaff, testPrisma } from './helpers';

describe('reports', () => {
  let f: BookingFixture;
  let base: string;
  // Three local days in the past: D1 (a holiday), D2, D3.
  let D1: string;
  let D2: string;
  let D3: string;

  beforeEach(async () => {
    f = await bookingFixture(); // Dr: every day 08:00–17:00, 30-minute slots, no daily cap
    base = `${f.base}/reports`;
    D1 = f.dayFromNow(-10);
    D2 = f.dayFromNow(-9);
    D3 = f.dayFromNow(-8);
  });

  const at = (day: string, hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number) as [number, number];
    return localToUtc(day, h * 60 + m, TZ);
  };

  async function appointment(
    day: string,
    hhmm: string,
    status: AppointmentStatus,
    channel: BookingChannel,
    createdAt: Date,
    hospitalId = f.hospitalId,
  ) {
    const startsAt = at(day, hhmm);
    return testPrisma.appointment.create({
      data: {
        hospitalId,
        doctorId: f.doctor.id,
        patientId: f.patient.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 30 * 60_000),
        status,
        channel,
        createdByType: 'USER',
        createdAt,
        ...(status === 'HELD' && { holdExpiresAt: new Date(startsAt.getTime()) }),
      },
    });
  }

  async function conversation(
    channel: 'WEB' | 'WHATSAPP' | 'VOICE',
    lines: { role: 'PATIENT' | 'ASSISTANT' | 'SYSTEM'; toolCalls?: object; event?: string }[],
    extra: { handoffReason?: string } = {},
  ) {
    const createdAt = at(D2, '11:00');
    const c = await testPrisma.conversation.create({
      data: {
        hospitalId: f.hospitalId,
        channel,
        createdAt,
        lastMessageAt: createdAt,
        handoffReason: extra.handoffReason ?? null,
        ...(channel === 'WHATSAPP' && { contactPhone: '+250788100777' }),
      },
    });
    for (const line of lines) {
      await testPrisma.message.create({
        data: {
          hospitalId: f.hospitalId,
          conversationId: c.id,
          role: line.role,
          content: 'x',
          ...(line.toolCalls && { toolCalls: line.toolCalls }),
          ...(line.event && { event: line.event }),
          createdAt,
        },
      });
    }
  }

  async function seedPeriod() {
    await testPrisma.holiday.create({
      data: { hospitalId: f.hospitalId, date: new Date(D1), name: 'Holiday' },
    });
    // One hour off on D2 (08:00–09:00): two slots less capacity.
    await testPrisma.timeBlock.create({
      data: {
        hospitalId: f.hospitalId,
        doctorId: f.doctor.id,
        startsAt: at(D2, '08:00'),
        endsAt: at(D2, '09:00'),
        reason: 'Meeting',
      },
    });
    const a1 = await appointment(D2, '09:00', 'COMPLETED', 'WEB_CHAT', at(D1, '07:15'));
    await appointment(D2, '09:30', 'CANCELLED', 'WEB_CHAT', at(D1, '07:40'));
    const a3 = await appointment(D2, '10:00', 'NO_SHOW', 'RECEPTION', at(D1, '20:05'));
    await appointment(D3, '14:00', 'CONFIRMED', 'WHATSAPP', at(D2, '20:30'));
    await appointment(D3, '15:00', 'HELD', 'WEB_FORM', at(D2, '21:00'));

    // A reminder reached the patient for a1 only; a3's failed.
    const reminder = (appointmentId: string, status: 'SENT' | 'FAILED') =>
      testPrisma.notification.create({
        data: {
          hospitalId: f.hospitalId,
          appointmentId,
          patientId: f.patient.id,
          kind: 'REMINDER_24H',
          status,
          dedupeKey: `${appointmentId}:REMINDER_24H`,
          scheduledFor: at(D1, '09:00'),
        },
      });
    await reminder(a1.id, 'SENT');
    await reminder(a3.id, 'FAILED');

    // Conversations: resolved, asked for a person, handed back, left, no patient line, approval only.
    await conversation('WEB', [
      { role: 'PATIENT' },
      { role: 'ASSISTANT', toolCalls: [{ name: 'confirmBooking', args: {}, ok: true }] },
    ]);
    await conversation('WHATSAPP', [{ role: 'PATIENT' }, { role: 'ASSISTANT' }], {
      handoffReason: 'PATIENT_REQUEST',
    });
    await conversation('WEB', [
      { role: 'PATIENT' },
      { role: 'SYSTEM', event: 'STAFF_JOINED' },
      { role: 'SYSTEM', event: 'STAFF_LEFT' },
    ]);
    await conversation('VOICE', [{ role: 'PATIENT' }, { role: 'ASSISTANT' }]);
    await conversation('WEB', [{ role: 'ASSISTANT' }]);
    await conversation('WEB', [
      { role: 'PATIENT' },
      {
        role: 'ASSISTANT',
        toolCalls: [
          { name: 'cancelAppointment', args: {}, ok: false, error: 'PATIENT_APPROVAL_NEEDED' },
        ],
      },
    ]);
  }

  it('is for hospital admins of that hospital only', async () => {
    await f.reception.get(base).expect(403);
    await f.doctorClient.get(base).expect(403);
    const otherAdmin = asUser(f.ctx.app, (await loginStaff(f.ctx.app, 'admin@b.test')).accessToken);
    await otherAdmin.get(base).expect(403);
    await f.admin.get(base).expect(200);
  });

  it('defaults to the last 30 days and refuses bad ranges', async () => {
    const res = await f.admin.get(base).expect(200);
    expect(res.body.range).toMatchObject({
      to: f.dayFromNow(0),
      from: f.dayFromNow(-29),
      days: 30,
    });
    expect((await f.admin.get(`${base}?from=${D3}&to=${D1}`).expect(400)).body.error.code).toBe(
      'INVALID_RANGE',
    );
    await f.admin.get(`${base}?from=2024-01-01&to=2025-12-31`).expect(400);
    await f.admin.get(`${base}?from=yesterday`).expect(400);
  });

  it('computes every report from the period’s data', async () => {
    await seedPeriod();
    // Another hospital's data never counts.
    const other = await testPrisma.conversation.create({
      data: { hospitalId: f.hospitalB.id, channel: 'WEB', createdAt: at(D2, '10:00') },
    });
    await testPrisma.message.create({
      data: {
        hospitalId: f.hospitalB.id,
        conversationId: other.id,
        role: 'PATIENT',
        content: 'x',
        createdAt: at(D2, '10:00'),
      },
    });

    const r = (await f.admin.get(`${base}?from=${D1}&to=${D3}`).expect(200)).body as ReportDto;
    expect(r.range).toMatchObject({ from: D1, to: D3, days: 3, timeZone: TZ });

    // Bookings: held and outside the period excluded.
    expect(r.bookings.total).toBe(4);
    expect(r.bookings.cancelled).toBe(1);
    const channels = Object.fromEntries(r.bookings.byChannel.map((c) => [c.channel, c.count]));
    expect(channels).toEqual({ WEB_FORM: 0, WEB_CHAT: 2, WHATSAPP: 1, VOICE: 0, RECEPTION: 1 });

    // Assistant: 5 conversations with a patient line.
    expect(r.assistant).toMatchObject({ total: 5, resolved: 1, handedOver: 2, other: 2 });
    expect(r.assistant.resolutionRate).toBeCloseTo(0.2);
    expect(r.assistant.handoffRate).toBeCloseTo(0.4);
    expect(r.assistant.handoffReasons).toEqual([{ reason: 'PATIENT_REQUEST', count: 1 }]);
    const conv = Object.fromEntries(r.assistant.byChannel.map((c) => [c.channel, c.count]));
    expect(conv).toEqual({ WEB: 3, WHATSAPP: 1, VOICE: 1 });

    // Attendance
    expect(r.attendance).toEqual({ attended: 1, noShow: 1, noShowRate: 0.5, unmarked: 1 });

    // Utilization: D1 is a holiday; D2 loses 1 h; 2 days × 9 h − 1 h = 1020 min; 90 booked.
    expect(r.utilization.doctors).toHaveLength(1);
    expect(r.utilization.doctors[0]).toMatchObject({
      doctorId: f.doctor.id,
      bookedMinutes: 90,
      capacityMinutes: 1020,
    });
    expect(r.utilization.overall.rate).toBeCloseTo(90 / 1020);

    // Peaks (hospital time): starts at 09, 10, 14; bookings made at 07, 07, 20, 20 (not the hold).
    expect(r.peaks.byStartHour[9]).toBe(1);
    expect(r.peaks.byStartHour[10]).toBe(1);
    expect(r.peaks.byStartHour[14]).toBe(1);
    expect(r.peaks.byStartHour.reduce((a, b) => a + b, 0)).toBe(3);
    expect(r.peaks.byStartWeekday.reduce((a, b) => a + b, 0)).toBe(3);
    expect(r.peaks.byBookingHour[7]).toBe(2);
    expect(r.peaks.byBookingHour[20]).toBe(2);

    // Reminders: a1 reminded and came; a3 not reached and missed it.
    expect(r.reminders).toEqual({
      sent: 1,
      failed: 1,
      skipped: 0,
      withReminder: { attended: 1, noShow: 0, noShowRate: 0 },
      withoutReminder: { attended: 0, noShow: 1, noShowRate: 1 },
    });
  });

  it('shows empty rates as null rather than dividing by zero', async () => {
    const r = (await f.admin.get(`${base}?from=${D1}&to=${D1}`).expect(200)).body as ReportDto;
    expect(r.assistant.resolutionRate).toBeNull();
    expect(r.attendance.noShowRate).toBeNull();
    expect(r.reminders.withReminder.noShowRate).toBeNull();
  });
});
