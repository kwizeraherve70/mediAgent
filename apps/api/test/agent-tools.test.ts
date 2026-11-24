import type { StructuredToolInterface } from '@langchain/core/tools';
import { pino } from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';

import { createAgentServices } from '@/agent/services';
import { createAgentTools, type AgentServices, type AgentSession } from '@/agent/tools';
import { localTime } from '@/agent/tools/context';

import { bookingFixture, TZ, type BookingFixture } from './booking-helpers';
import { testPrisma } from './helpers';

// Tool results are JSON the model reads; the tests drill into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Result = Record<string, any> & { ok: boolean; error?: string };

describe('agent tools', () => {
  let f: BookingFixture;
  let services: AgentServices;
  let departmentId: string;
  let conversationId: string;

  beforeEach(async () => {
    f = await bookingFixture();
    const department = await testPrisma.department.create({
      data: {
        hospitalId: f.hospitalId,
        name: 'Cardiology',
        description: 'Heart check-ups and follow-ups',
        serviceKeywords: ['heart', 'ECG'],
      },
    });
    departmentId = department.id;
    await testPrisma.doctor.update({ where: { id: f.doctor.id }, data: { departmentId } });
    // A department in the other hospital, which must never show up.
    await testPrisma.department.create({
      data: { hospitalId: f.hospitalB.id, name: 'Hidden B', serviceKeywords: ['secret'] },
    });
    services = createAgentServices({
      prisma: testPrisma,
      clock: f.ctx.clock.now,
      logger: pino({ level: 'silent' }),
      signalOutbox: () => undefined,
    });
    conversationId = (await services.conversations.startWeb(f.hospitalId, { locale: 'en' }))
      .conversation.id;
  });

  /** A session as the server builds it for one patient message. */
  function sessionFor(patientId: string | null = f.patient.id): AgentSession {
    return {
      hospitalId: f.hospitalId,
      conversationId,
      timeZone: TZ,
      locale: 'en',
      patientId,
      bookingChannel: 'WEB_CHAT',
      turnStartedAt: f.ctx.clock.now(),
      holds: [],
      pendingChanges: [],
      toolLog: [],
      ui: {},
    };
  }

  /** The patient writes again: a later turn of the same conversation. */
  function nextTurn(session: AgentSession) {
    f.ctx.clock.advanceSeconds(20);
    session.turnStartedAt = f.ctx.clock.now();
    session.toolLog = [];
  }

  async function call(session: AgentSession, name: string, args: object = {}): Promise<Result> {
    const tool = createAgentTools(services, session).find((t) => t.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return JSON.parse(String(await tool.invoke(args)));
  }

  const statusOf = async (id: string) =>
    (await testPrisma.appointment.findUnique({ where: { id } }))?.status;

  it('exposes no tool argument that names a hospital or a patient', () => {
    const tools: StructuredToolInterface[] = createAgentTools(services, sessionFor());
    expect(tools.map((t) => t.name).sort()).toEqual([
      'cancelAppointment',
      'confirmBooking',
      'findDepartments',
      'findDoctors',
      'getAvailableSlots',
      'holdSlot',
      'lookupMyAppointments',
      'requestHuman',
      'rescheduleAppointment',
      'savePatientName',
    ]);
    for (const tool of tools) {
      const keys = Object.keys((tool.schema as { shape: object }).shape);
      expect(
        keys.filter((k) => /hospital|patient/i.test(k)),
        tool.name,
      ).toEqual([]);
    }
  });

  describe('finding departments, doctors and times', () => {
    it("lists only this hospital's departments, with the hospital's own words", async () => {
      const result = await call(sessionFor(null), 'findDepartments');
      expect(result).toEqual({
        ok: true,
        departments: [
          {
            departmentId,
            name: 'Cardiology',
            description: 'Heart check-ups and follow-ups',
            keywords: ['heart', 'ECG'],
          },
        ],
      });
    });

    it('lists bookable doctors, by department', async () => {
      const result = await call(sessionFor(null), 'findDoctors', { departmentId });
      expect(result.doctors).toEqual([
        expect.objectContaining({ doctorId: f.doctor.id, department: 'Cardiology' }),
      ]);
    });

    it('gives free times as 24-hour local times, for a department or a doctor', async () => {
      const day = f.dayFromNow(2);
      const byDepartment = await call(sessionFor(null), 'getAvailableSlots', {
        departmentId,
        from: day,
      });
      expect(byDepartment.ok).toBe(true);
      expect(byDepartment.totalFree).toBe(18); // 08:00–17:00 in 30-minute slots
      expect(byDepartment.slots).toHaveLength(8); // capped for the model
      expect(byDepartment.slots[0]).toMatchObject({
        doctorId: f.doctor.id,
        startsAt: f.at(2, '08:00'),
        local: expect.stringMatching(new RegExp(`^\\w{3} ${day} 08:00$`)),
      });

      const byDoctor = await call(sessionFor(null), 'getAvailableSlots', {
        doctorId: f.doctor.id,
        from: day,
      });
      expect(byDoctor.totalFree).toBe(18);
    });

    it('can start from a time of day, and says when more times exist', async () => {
      const day = f.dayFromNow(2);
      const afternoon = await call(sessionFor(null), 'getAvailableSlots', {
        doctorId: f.doctor.id,
        from: day,
        fromTime: '14:00',
      });
      expect(afternoon.totalFree).toBe(6); // 14:00 … 16:30
      expect(afternoon.slots[0].local).toMatch(/ 14:00$/);
      expect(afternoon.more).toBeUndefined();

      const allDay = await call(sessionFor(null), 'getAvailableSlots', {
        doctorId: f.doctor.id,
        from: day,
      });
      expect(allDay.more).toMatch(/fromTime/);
    });

    it('refuses unclear or over-long ranges and doctors from elsewhere', async () => {
      const s = sessionFor(null);
      const day = f.dayFromNow(1);
      expect((await call(s, 'getAvailableSlots', { from: day })).error).toBe('INVALID_ARGUMENTS');
      expect(
        (await call(s, 'getAvailableSlots', { departmentId, doctorId: f.doctor.id, from: day }))
          .error,
      ).toBe('INVALID_ARGUMENTS');
      expect(
        (await call(s, 'getAvailableSlots', { departmentId, from: day, to: f.dayFromNow(9) }))
          .error,
      ).toBe('INVALID_DATES');

      const doctorB = await testPrisma.doctor.create({
        data: { hospitalId: f.hospitalB.id, userId: f.users.adminB.id, title: 'GP' },
      });
      expect((await call(s, 'getAvailableSlots', { doctorId: doctorB.id, from: day })).error).toBe(
        'DOCTOR_NOT_FOUND',
      );
      expect(s.toolLog.map((e) => e.ok)).toEqual([false, false, false, false]);
    });
  });

  describe('booking (hold, then confirm in a later message)', () => {
    it('asks a visitor to verify their email before holding or looking anything up', async () => {
      const s = sessionFor(null);
      const held = await call(s, 'holdSlot', { doctorId: f.doctor.id, startsAt: f.at(1, '10:00') });
      expect(held).toMatchObject({ ok: false, error: 'VERIFICATION_REQUIRED' });
      expect((await call(s, 'lookupMyAppointments')).error).toBe('VERIFICATION_REQUIRED');
      expect(await testPrisma.appointment.count()).toBe(0);
    });

    it('never books in the same reply that held the time', async () => {
      const s = sessionFor();
      const held = await call(s, 'holdSlot', { doctorId: f.doctor.id, startsAt: f.at(1, '10:00') });
      expect(held).toMatchObject({ ok: true, hold: { status: 'HELD' } });
      expect(held.hold.starts).toBe(localTime(f.at(1, '10:00'), TZ));
      const id = held.hold.appointmentId as string;

      const tooSoon = await call(s, 'confirmBooking', { appointmentId: id });
      expect(tooSoon).toMatchObject({ ok: false, error: 'PATIENT_APPROVAL_NEEDED' });
      expect(await statusOf(id)).toBe('HELD');

      nextTurn(s); // the patient answers "yes"
      const booked = await call(s, 'confirmBooking', { appointmentId: id });
      expect(booked).toMatchObject({ ok: true, appointment: { status: 'CONFIRMED' } });
      expect(booked.outcome).toMatch(/^CONFIRMED/);
      expect(await statusOf(id)).toBe('CONFIRMED');
      expect(await testPrisma.appointment.findUnique({ where: { id } })).toMatchObject({
        channel: 'WEB_CHAT',
        createdByType: 'PATIENT',
      });
      expect(s.holds).toEqual([]);
    });

    it("only confirms holds made in this conversation, and never another patient's", async () => {
      const s = sessionFor();
      const other = await testPrisma.patient.create({
        data: { hospitalId: f.hospitalId, email: 'other@patient.test', fullName: 'Other' },
      });
      const theirs = await call(sessionFor(other.id), 'holdSlot', {
        doctorId: f.doctor.id,
        startsAt: f.at(1, '11:00'),
      });
      const theirId = theirs.hold.appointmentId as string;

      nextTurn(s);
      expect((await call(s, 'confirmBooking', { appointmentId: theirId })).error).toBe(
        'UNKNOWN_HOLD',
      );
      // Even if the id were planted in this session, the booking service checks ownership.
      s.holds.push({ appointmentId: theirId, createdAt: new Date(0).toISOString() });
      expect((await call(s, 'confirmBooking', { appointmentId: theirId })).error).toBe(
        'APPOINTMENT_NOT_FOUND',
      );
      expect(await statusOf(theirId)).toBe('HELD');
    });

    it('accepts a hospital-local "YYYY-MM-DD HH:MM" as well as the exact instant', async () => {
      const s = sessionFor();
      const held = await call(s, 'holdSlot', {
        doctorId: f.doctor.id,
        startsAt: `${f.dayFromNow(1)} 10:00`,
      });
      expect(held.ok).toBe(true);
      const row = await testPrisma.appointment.findFirstOrThrow({ where: { status: 'HELD' } });
      expect(row.startsAt.toISOString()).toBe(f.at(1, '10:00'));
    });

    it('says "requested" when the doctor approves bookings', async () => {
      await testPrisma.doctor.update({
        where: { id: f.doctor.id },
        data: { requiresApproval: true },
      });
      const s = sessionFor();
      const held = await call(s, 'holdSlot', { doctorId: f.doctor.id, startsAt: f.at(1, '10:00') });
      expect(held.doctorApprovesBookings).toBe(true);
      nextTurn(s);
      const result = await call(s, 'confirmBooking', { appointmentId: held.hold.appointmentId });
      expect(result.appointment.status).toBe('PENDING');
      expect(result.outcome).toMatch(/^REQUESTED/);
    });

    it('saves the name a nameless patient gives, so the booking can be confirmed', async () => {
      const nameless = await testPrisma.patient.create({
        data: { hospitalId: f.hospitalId, email: 'new@patient.test' },
      });
      const s = sessionFor(nameless.id);
      const held = await call(s, 'holdSlot', { doctorId: f.doctor.id, startsAt: f.at(1, '10:00') });
      nextTurn(s);
      expect((await call(s, 'confirmBooking', { appointmentId: held.hold.appointmentId })).ok).toBe(
        false,
      ); // no name yet

      expect(await call(s, 'savePatientName', { fullName: '  Amina Uwase ' })).toMatchObject({
        ok: true,
        savedName: 'Amina Uwase',
        next: expect.stringMatching(/call confirmBooking now/), // a time is held
      });
      nextTurn(s);
      expect((await call(s, 'confirmBooking', { appointmentId: held.hold.appointmentId })).ok).toBe(
        true,
      );
    });
  });

  describe('changes need the patient to agree in a later message', () => {
    async function confirmedAppointment(s: AgentSession, hhmm = '10:00') {
      const held = await call(s, 'holdSlot', { doctorId: f.doctor.id, startsAt: f.at(1, hhmm) });
      nextTurn(s);
      await call(s, 'confirmBooking', { appointmentId: held.hold.appointmentId });
      return held.hold.appointmentId as string;
    }

    it('cancels only after a proposal and a later yes', async () => {
      const s = sessionFor();
      const id = await confirmedAppointment(s);

      nextTurn(s);
      const proposed = await call(s, 'cancelAppointment', { appointmentId: id });
      expect(proposed).toMatchObject({
        ok: false,
        error: 'PATIENT_APPROVAL_NEEDED',
        proposal: { appointment: { appointmentId: id } },
      });
      // Calling again in the same reply does not count as the patient's answer.
      expect((await call(s, 'cancelAppointment', { appointmentId: id })).ok).toBe(false);
      expect(await statusOf(id)).toBe('CONFIRMED');

      nextTurn(s);
      expect(await call(s, 'cancelAppointment', { appointmentId: id })).toMatchObject({
        ok: true,
        appointment: { status: 'CANCELLED' },
      });
    });

    it('forgets a proposal after 15 minutes', async () => {
      const s = sessionFor();
      const id = await confirmedAppointment(s);
      nextTurn(s);
      await call(s, 'cancelAppointment', { appointmentId: id });
      f.ctx.clock.advanceSeconds(16 * 60);
      nextTurn(s);
      expect((await call(s, 'cancelAppointment', { appointmentId: id })).error).toBe(
        'PATIENT_APPROVAL_NEEDED',
      );
      expect(await statusOf(id)).toBe('CONFIRMED');
    });

    it('reschedules only to the exact time the patient agreed to', async () => {
      const s = sessionFor();
      const id = await confirmedAppointment(s);
      nextTurn(s);
      await call(s, 'rescheduleAppointment', { appointmentId: id, newStartsAt: f.at(1, '14:00') });

      nextTurn(s); // the patient agreed to 14:00, but the model now asks for 15:00
      expect(
        (
          await call(s, 'rescheduleAppointment', {
            appointmentId: id,
            newStartsAt: f.at(1, '15:00'),
          })
        ).error,
      ).toBe('PATIENT_APPROVAL_NEEDED');
      expect(
        (
          await call(s, 'rescheduleAppointment', {
            appointmentId: id,
            newStartsAt: f.at(1, '14:00'),
          })
        ).ok,
      ).toBe(true);
      const moved = await testPrisma.appointment.findFirst({
        where: { rescheduledFromId: id },
      });
      expect(moved?.startsAt.toISOString()).toBe(f.at(1, '14:00'));
    });
  });

  it('shows the patient only their own upcoming appointments', async () => {
    const s = sessionFor();
    const held = await call(s, 'holdSlot', { doctorId: f.doctor.id, startsAt: f.at(1, '10:00') });
    nextTurn(s);
    await call(s, 'confirmBooking', { appointmentId: held.hold.appointmentId });

    const other = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, email: 'other@patient.test', fullName: 'Other' },
    });
    const os = sessionFor(other.id);
    const theirs = await call(os, 'holdSlot', {
      doctorId: f.doctor.id,
      startsAt: f.at(1, '11:00'),
    });
    nextTurn(os);
    await call(os, 'confirmBooking', { appointmentId: theirs.hold.appointmentId });

    const mine = await call(s, 'lookupMyAppointments');
    expect(mine.appointments.map((a: { appointmentId: string }) => a.appointmentId)).toEqual([
      held.hold.appointmentId,
    ]);
    expect(JSON.stringify(mine)).not.toMatch(/@patient\.test/); // no contact details to the model
  });

  it('hands over to reception, but cannot claim an emergency', async () => {
    const s = sessionFor(null);
    expect(await call(s, 'requestHuman', { reason: 'PATIENT_REQUEST' })).toMatchObject({
      ok: true,
      flagged: true,
    });
    expect((await services.conversations.get(f.hospitalId, conversationId)).handoffReason).toBe(
      'PATIENT_REQUEST',
    );
    await expect(call(s, 'requestHuman', { reason: 'EMERGENCY' })).rejects.toThrow();
  });
});
