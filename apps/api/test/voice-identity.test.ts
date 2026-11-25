import { pino } from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';

import { createAgentServices } from '@/agent/services';
import { createAgentTools, type AgentServices, type AgentSession } from '@/agent/tools';
import { namesMatch } from '@/agent/tools/confirm-caller-name';

import { bookingFixture, TZ, type BookingFixture } from './booking-helpers';
import { testPrisma } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Result = Record<string, any> & { ok: boolean; error?: string };

describe('namesMatch', () => {
  it('matches every word of the record, in any order, without accents or case', () => {
    expect(namesMatch('Eric Habimana', 'habimana eric')).toBe(true);
    expect(namesMatch('Éric Habimana', 'Eric HABIMANA')).toBe(true);
    expect(namesMatch('Marie-Claire Uwase', 'Marie Claire Uwase')).toBe(true);
    expect(namesMatch('Eric Habimana', 'My name is Eric Habimana')).toBe(true);
    expect(namesMatch('Eric J. Habimana', 'Eric Habimana')).toBe(true); // initials ignored
  });

  it('refuses a partial or different name', () => {
    expect(namesMatch('Eric Habimana', 'Eric')).toBe(false);
    expect(namesMatch('Eric Habimana', 'Erik Habimana')).toBe(false);
    expect(namesMatch('Eric Habimana', 'Jean Mugisha')).toBe(false);
    expect(namesMatch('', 'anything')).toBe(false);
  });
});

describe('confirmCallerName (voice)', () => {
  let f: BookingFixture;
  let services: AgentServices;
  let conversationId: string;

  beforeEach(async () => {
    f = await bookingFixture(); // patient "Peter Patient", +250788100001
    services = createAgentServices({
      prisma: testPrisma,
      clock: f.ctx.clock.now,
      logger: pino({ level: 'silent' }),
      signalOutbox: () => undefined,
    });
    conversationId = (
      await services.conversations.startVoice(f.hospitalId, {
        callId: 'call-1',
        contactPhone: '+250788100001',
        locale: 'en',
      })
    ).id;
  });

  function voiceSession(callerCandidateId: string | null = f.patient.id): AgentSession {
    return {
      hospitalId: f.hospitalId,
      conversationId,
      timeZone: TZ,
      locale: 'en',
      patientId: null,
      bookingChannel: 'VOICE',
      turnStartedAt: f.ctx.clock.now(),
      holds: [],
      pendingChanges: [],
      toolLog: [],
      ui: {},
      callerCandidateId,
      nameAttempts: 0,
      canTransfer: true,
    };
  }

  async function call(session: AgentSession, name: string, args: object = {}): Promise<Result> {
    const tool = createAgentTools(services, session).find((t) => t.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return JSON.parse(String(await tool.invoke(args)));
  }

  it('exists on phone calls only', () => {
    const names = (s: AgentSession) => createAgentTools(services, s).map((t) => t.name);
    expect(names(voiceSession())).toContain('confirmCallerName');
    expect(names({ ...voiceSession(), bookingChannel: 'WEB_CHAT' })).not.toContain(
      'confirmCallerName',
    );
  });

  it('asks for the name before anything personal, then unlocks the patient', async () => {
    const session = voiceSession();
    const blocked = await call(session, 'lookupMyAppointments');
    expect(blocked).toMatchObject({ ok: false, error: 'VERIFICATION_REQUIRED' });
    expect(blocked.message).toContain('confirmCallerName');
    expect(blocked.message).not.toMatch(/email|code/i);

    const confirmed = await call(session, 'confirmCallerName', { fullName: 'patient peter' });
    expect(confirmed).toMatchObject({ ok: true, confirmed: true });
    expect(session.patientId).toBe(f.patient.id);
    const conversation = await testPrisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    expect(conversation.patientId).toBe(f.patient.id);
    expect(await call(session, 'lookupMyAppointments')).toMatchObject({ ok: true });
  });

  it('never reveals the registered name; two wrong names go to reception', async () => {
    const session = voiceSession();
    const first = await call(session, 'confirmCallerName', { fullName: 'Jean Mugisha' });
    expect(first).toMatchObject({ ok: false, error: 'NAME_NOT_CONFIRMED' });
    expect(JSON.stringify(first)).not.toMatch(/peter|patient/i);

    const second = await call(session, 'confirmCallerName', { fullName: 'Jean Mugisha' });
    expect(second).toMatchObject({ ok: false, error: 'NAME_NOT_CONFIRMED' });
    expect(second.message).toMatch(/reception/);
    const conversation = await testPrisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    expect(conversation).toMatchObject({ patientId: null, handoffReason: 'IDENTITY_UNCLEAR' });

    // Even the right name is refused now.
    expect(await call(session, 'confirmCallerName', { fullName: 'Peter Patient' })).toMatchObject({
      ok: false,
      error: 'CANNOT_CONFIRM_CALLER',
    });
    expect(session.patientId).toBeNull();
  });

  it('without a caller-ID match, offers reception instead of asking for a name', async () => {
    const session = voiceSession(null);
    const blocked = await call(session, 'holdSlot', {
      doctorId: f.doctor.id,
      startsAt: f.at(2, '10:00'),
    });
    expect(blocked.message).toMatch(/reception/);
    expect(blocked.message).not.toMatch(/confirmCallerName/);
    expect(await call(session, 'confirmCallerName', { fullName: 'Peter Patient' })).toMatchObject({
      error: 'CANNOT_CONFIRM_CALLER',
    });
  });

  it('tells the caller about a transfer or a callback, as configured', async () => {
    const withTransfer = await call(voiceSession(), 'requestHuman', { reason: 'PATIENT_REQUEST' });
    expect(withTransfer.next).toMatch(/connecting them to reception/);
    const noTransfer = await call({ ...voiceSession(), canTransfer: false }, 'requestHuman', {
      reason: 'PATIENT_REQUEST',
    });
    expect(noTransfer.next).toMatch(/call them back/);
  });
});
