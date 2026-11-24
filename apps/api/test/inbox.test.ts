import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { pino } from 'pino';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type {
  ChatLiveEvent,
  ChatStreamEvent,
  InboxConversationDetailDto,
  InboxConversationDto,
  InboxStreamEvent,
} from '@mediagent/shared';

import { createAgent } from '@/agent/graph';
import { createAgentServices } from '@/agent/services';
import { handoverTranscript } from '@/channels/handover';
import { createCheckpointer, type Checkpointer } from '@/infra/checkpointer';
import { createLocalConversationEvents } from '@/modules/conversations/events';

import {
  asUser,
  createTestApp,
  createTestClock,
  loginStaff,
  resetDatabase,
  seedTwoTenants,
  testPrisma,
} from './helpers';
import { callTool, say, ScriptedChatModel } from './scripted-model';
import { testDatabaseUrl } from './setup/database-url';

const logger = pino({ level: 'silent' });
const CHAT = '/api/v1/public/hospitals/hospital-a/chat';

function parseEvents<E>(body: string): E[] {
  return body
    .split('\n\n')
    .map((block) => block.split('\n').find((line) => line.startsWith('data: ')))
    .filter((line): line is string => Boolean(line))
    .map((line) => JSON.parse(line.slice('data: '.length)) as E);
}

/** Reads a live SSE stream from a real server until `until` matches an event. */
async function openStream<E extends { type: string }>(
  url: string,
  headers: Record<string, string>,
) {
  const controller = new AbortController();
  const res = await fetch(url, { headers, signal: controller.signal });
  if (!res.ok || !res.body) throw new Error(`stream failed: ${res.status}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const seen: E[] = [];
  let buffer = '';
  async function next(until: (event: E) => boolean, timeoutMs = 3000): Promise<E> {
    const found = seen.find(until);
    if (found) return found;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (Date.now() > deadline) throw new Error('no matching event');
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('no matching event')), deadline - Date.now()),
        ),
      ]);
      if (done) throw new Error('stream ended');
      buffer += value;
      let end: number;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const events = parseEvents<E>(buffer.slice(0, end + 2));
        buffer = buffer.slice(end + 2);
        seen.push(...events);
      }
      const match = seen.find(until);
      if (match) return match;
    }
  }
  return { next, close: () => controller.abort(), seen };
}

describe('reception inbox', () => {
  let checkpointer: Checkpointer;
  let model: ScriptedChatModel;
  let ctx: ReturnType<typeof createTestApp>;
  let t: Awaited<ReturnType<typeof seedTwoTenants>>;
  let events: ReturnType<typeof createLocalConversationEvents>;
  let reception: ReturnType<typeof asUser>;
  let admin: ReturnType<typeof asUser>;
  let base: string;

  beforeAll(async () => {
    checkpointer = await createCheckpointer(testDatabaseUrl());
  });
  afterAll(async () => {
    await checkpointer.close();
  });

  beforeEach(async () => {
    await resetDatabase();
    t = await seedTwoTenants();
    const clock = createTestClock();
    model = new ScriptedChatModel();
    events = createLocalConversationEvents();
    const agent = createAgent({
      models: { primary: model, fallback: null },
      services: createAgentServices({
        prisma: testPrisma,
        clock: clock.now,
        logger,
        signalOutbox: () => undefined,
        events,
      }),
      checkpointer: checkpointer.saver,
      logger,
      clock: clock.now,
    });
    ctx = createTestApp({ agent, clock: clock.now, conversationEvents: events });
    reception = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    admin = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@a.test')).accessToken);
    base = `/api/v1/hospitals/${t.hospitalA.id}/conversations`;
  });

  async function start() {
    const res = await request(ctx.app).post(`${CHAT}/conversations`).send({}).expect(201);
    return res.body as { conversation: { id: string }; visitorToken: string };
  }

  async function send(chat: { conversation: { id: string }; visitorToken: string }, text: string) {
    const res = await request(ctx.app)
      .post(`${CHAT}/conversations/${chat.conversation.id}/messages`)
      .set('x-visitor-token', chat.visitorToken)
      .send({ text })
      .buffer(true)
      .parse((r, done) => {
        let body = '';
        r.on('data', (chunk: Buffer) => (body += chunk.toString()));
        r.on('end', () => done(null, body));
      });
    return { status: res.status, events: parseEvents<ChatStreamEvent>(res.body as string) };
  }

  const list = async (view: string) =>
    (await reception.get(`${base}?view=${view}`).expect(200)).body.items as InboxConversationDto[];

  it('is for reception and admins of the hospital only', async () => {
    const chat = await start();
    const doctor = asUser(ctx.app, (await loginStaff(ctx.app, 'doctor@a.test')).accessToken);
    await doctor.get(base).expect(403);
    const otherAdmin = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@b.test')).accessToken);
    await otherAdmin.get(base).expect(403);
    await otherAdmin.post(`${base}/${chat.conversation.id}/takeover`).expect(403);
    // Through its own hospital's path, the other hospital cannot see this conversation either.
    await otherAdmin
      .get(`/api/v1/hospitals/${t.hospitalB.id}/conversations/${chat.conversation.id}`)
      .expect(404);
    await otherAdmin
      .post(`/api/v1/hospitals/${t.hospitalB.id}/conversations/${chat.conversation.id}/takeover`)
      .expect(404);
    await request(ctx.app).get(base).expect(401);
  });

  it('lists conversations by view, emergencies first, with the tool-call audit', async () => {
    const quiet = await start();
    model.push(callTool('findDepartments'), say('We have no departments listed yet.'));
    await send(quiet, 'Which departments do you have?');

    const asked = await start();
    model.push(
      callTool('requestHuman', { reason: 'PATIENT_REQUEST' }),
      say('Reception will reply.'),
    );
    await send(asked, 'Can I talk to a person?');

    const emergency = await start();
    await send(emergency, "I can't breathe, it's an emergency");

    const attention = await list('attention');
    expect(attention.map((c) => c.id)).toEqual([emergency.conversation.id, asked.conversation.id]);
    expect(attention[0]).toMatchObject({ handoffReason: 'EMERGENCY', reviewFlag: 'EMERGENCY' });
    expect(attention[1]).toMatchObject({
      handoffReason: 'PATIENT_REQUEST',
      state: 'AI',
      lastMessage: { role: 'ASSISTANT', content: 'Reception will reply.' },
    });
    expect((await list('recent')).map((c) => c.id).sort()).toEqual(
      [quiet.conversation.id, asked.conversation.id, emergency.conversation.id].sort(),
    );
    expect((await list('review')).map((c) => c.id)).toEqual([emergency.conversation.id]);
    expect(await list('closed')).toEqual([]);

    const detail = (await reception.get(`${base}/${quiet.conversation.id}`).expect(200))
      .body as InboxConversationDetailDto;
    expect(detail.messages.map((m) => [m.role, m.toolCalls])).toEqual([
      ['PATIENT', []],
      ['ASSISTANT', [{ name: 'findDepartments', args: {}, ok: true }]],
    ]);
    const flagged = (await reception.get(`${base}/${emergency.conversation.id}`).expect(200))
      .body as InboxConversationDetailDto;
    expect(flagged.messages.at(-1)).toMatchObject({ role: 'ASSISTANT', event: 'EMERGENCY' });
  });

  it('take over pauses the assistant; only the receptionist who took it writes', async () => {
    const chat = await start();
    const path = `${base}/${chat.conversation.id}`;
    expect(
      (await reception.post(`${path}/messages`, { text: 'Hi' }).expect(409)).body.error.code,
    ).toBe('NOT_TAKEN_OVER');

    const taken = (await reception.post(`${path}/takeover`).expect(200))
      .body as InboxConversationDetailDto;
    expect(taken.conversation).toMatchObject({
      state: 'HUMAN',
      assignedTo: { id: t.users.receptionA.id },
    });
    expect(taken.messages.at(-1)).toMatchObject({ role: 'SYSTEM', event: 'STAFF_JOINED' });
    await reception.post(`${path}/takeover`).expect(200); // repeat is harmless
    expect((await admin.post(`${path}/takeover`).expect(409)).body.error.code).toBe(
      'CONVERSATION_ASSIGNED',
    );
    expect(
      (await admin.post(`${path}/messages`, { text: 'Me too' }).expect(409)).body.error.code,
    ).toBe('CONVERSATION_ASSIGNED');

    const reply = await reception.post(`${path}/messages`, { text: 'Hello, this is reception.' });
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({
      role: 'STAFF',
      author: { id: t.users.receptionA.id },
      content: 'Hello, this is reception.',
    });

    const patient = await send(chat, 'Thanks!');
    expect(patient.events.map((e) => e.type)).toEqual(['accepted', 'waiting', 'done']);
    expect(model.calls).toHaveLength(0);

    // The patient sees the reception line and the join notice (with its event code).
    const history = await request(ctx.app)
      .get(`${CHAT}/conversations/${chat.conversation.id}/messages`)
      .set('x-visitor-token', chat.visitorToken)
      .expect(200);
    expect(
      history.body.messages.map((m: { role: string; event?: string }) => [m.role, m.event]),
    ).toEqual([
      ['SYSTEM', 'STAFF_JOINED'],
      ['STAFF', undefined],
      ['PATIENT', undefined],
    ]);

    const audit = await testPrisma.auditLog.findMany({
      where: { action: 'conversation.takeover' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorId: t.users.receptionA.id,
      entityId: chat.conversation.id,
    });
  });

  it('hand back: the assistant answers again and is told what reception said', async () => {
    const chat = await start();
    model.push(
      callTool('requestHuman', { reason: 'PATIENT_REQUEST' }),
      say('Reception will reply.'),
    );
    await send(chat, 'I need a person');
    const path = `${base}/${chat.conversation.id}`;
    await reception.post(`${path}/takeover`).expect(200);
    await reception.post(`${path}/messages`, { text: 'Your Friday visit is moved to 10:00.' });
    await send(chat, 'Great, thank you');
    expect((await admin.post(`${path}/handback`).expect(200)).body.conversation).toMatchObject({
      state: 'AI',
      assignedTo: null,
      handoffReason: null,
    });
    expect((await admin.post(`${path}/handback`).expect(409)).body.error.code).toBe(
      'NOT_TAKEN_OVER',
    );

    model.push(say('Anything else I can help with?'));
    const next = await send(chat, 'One more question');
    expect(next.events.map((e) => e.type)).toEqual(['accepted', 'reply', 'done']);
    const system = String(model.calls.at(-1)?.[0]?.content);
    expect(system).toContain('Reception: Your Friday visit is moved to 10:00.');
    expect(system).toContain('Patient: Great, thank you');
    expect(system).not.toContain('One more question'); // the new message is the patient's turn

    // The note stays in the agent's state for later turns, and is not rebuilt from old lines.
    model.push(say('Sure.'));
    await send(chat, 'And another');
    expect(String(model.calls.at(-1)?.[0]?.content)).toContain('Reception: Your Friday visit');
  });

  it('closes a conversation for good', async () => {
    const chat = await start();
    const path = `${base}/${chat.conversation.id}`;
    const closed = (await reception.post(`${path}/close`).expect(200))
      .body as InboxConversationDetailDto;
    expect(closed.conversation.state).toBe('CLOSED');
    expect(closed.messages.at(-1)).toMatchObject({ role: 'SYSTEM', event: 'CLOSED' });
    expect((await reception.post(`${path}/close`).expect(409)).body.error.code).toBe(
      'CONVERSATION_CLOSED',
    );
    expect((await reception.post(`${path}/takeover`).expect(409)).body.error.code).toBe(
      'CONVERSATION_CLOSED',
    );
    expect((await send(chat, 'hello')).status).toBe(409);
    expect((await list('closed')).map((c) => c.id)).toEqual([chat.conversation.id]);
  });

  it('flags guardrail turns for review until someone marks them reviewed', async () => {
    const chat = await start();
    model.push(say('Take 500 mg of paracetamol twice a day.'));
    await send(chat, 'My head hurts, what should I take?');
    const path = `${base}/${chat.conversation.id}`;
    const flagged = (await reception.get(path).expect(200)).body as InboxConversationDetailDto;
    expect(flagged.conversation).toMatchObject({ reviewFlag: 'UNSAFE_REPLY_REPLACED' });
    expect(flagged.messages.at(-1)).toMatchObject({ event: 'UNSAFE_REPLY_REPLACED' });

    const reviewed = (await reception.post(`${path}/review`).expect(200))
      .body as InboxConversationDetailDto;
    expect(reviewed.conversation.reviewedAt).not.toBeNull();
    expect(await list('review')).toEqual([]);
    expect((await reception.post(`${path}/review`).expect(409)).body.error.code).toBe(
      'NOTHING_TO_REVIEW',
    );

    // A new event after the review flags it again.
    await send(chat, "Help, he's not breathing, emergency!");
    expect((await list('review')).map((c) => [c.id, c.reviewFlag])).toEqual([
      [chat.conversation.id, 'EMERGENCY'],
    ]);
  });

  describe('live streams', () => {
    let server: Server;
    let url: string;
    beforeEach(async () => {
      server = ctx.app.listen(0);
      await new Promise((resolve) => server.once('listening', resolve));
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterEach(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });

    it('the inbox sees new chats and messages; the patient sees reception join and reply', async () => {
      const { accessToken } = await loginStaff(ctx.app, 'reception@a.test');
      const inbox = await openStream<InboxStreamEvent>(`${url}${base}/events`, {
        Authorization: `Bearer ${accessToken}`,
      });
      await inbox.next((e) => e.type === 'ready');

      const chat = await start();
      await inbox.next(
        (e) => e.type === 'conversation' && e.conversation.id === chat.conversation.id,
      );
      model.push(say('Hello! How can I help?'));
      await send(chat, 'Hello');
      const patientLine = await inbox.next(
        (e) => e.type === 'message' && e.message.role === 'PATIENT',
      );
      expect(patientLine).toMatchObject({
        conversationId: chat.conversation.id,
        message: { content: 'Hello' },
      });
      await inbox.next((e) => e.type === 'message' && e.message.role === 'ASSISTANT');

      const patient = await openStream<ChatLiveEvent>(
        `${url}${CHAT}/conversations/${chat.conversation.id}/events`,
        { 'x-visitor-token': chat.visitorToken },
      );
      await patient.next((e) => e.type === 'ready');
      await reception.post(`${base}/${chat.conversation.id}/takeover`).expect(200);
      await reception.post(`${base}/${chat.conversation.id}/messages`, { text: 'Reception here.' });
      await patient.next((e) => e.type === 'conversation' && e.conversation.state === 'HUMAN');
      const staffLine = await patient.next(
        (e) => e.type === 'message' && e.message.role === 'STAFF',
      );
      expect(staffLine).toMatchObject({ message: { content: 'Reception here.' } });
      expect(JSON.stringify(staffLine)).not.toContain(t.users.receptionA.id); // no staff details

      // Another conversation's events do not reach this patient.
      const other = await start();
      await reception.post(`${base}/${other.conversation.id}/takeover`).expect(200);
      await reception.post(`${base}/${other.conversation.id}/messages`, { text: 'Not yours.' });
      await inbox.next((e) => e.type === 'message' && e.message.content === 'Not yours.');
      expect(JSON.stringify(patient.seen)).not.toContain('Not yours.');

      inbox.close();
      patient.close();
    });

    it('the patient stream needs the visitor token', async () => {
      const chat = await start();
      const res = await fetch(`${url}${CHAT}/conversations/${chat.conversation.id}/events`, {
        headers: { 'x-visitor-token': 'wrong' },
      });
      expect(res.status).toBe(404);
    });
  });
});

describe('handoverTranscript', () => {
  const at = new Date();
  const line = (id: string, role: string, content: string, event: string | null = null) =>
    ({ id, role, content, event, createdAt: at }) as never;

  it('is empty unless reception handed the chat back since the last reply', () => {
    expect(
      handoverTranscript([line('1', 'PATIENT', 'hi'), line('2', 'ASSISTANT', 'hello')], ['x']),
    ).toBeNull();
    // Taken over but not handed back yet: the assistant is not answering anyway.
    expect(
      handoverTranscript(
        [line('1', 'ASSISTANT', 'hello'), line('2', 'SYSTEM', 'joined', 'STAFF_JOINED')],
        ['x'],
      ),
    ).toBeNull();
  });

  it('lists what the patient and reception said, without the current message', () => {
    const transcript = handoverTranscript(
      [
        line('1', 'ASSISTANT', 'Reception will reply.'),
        line('2', 'SYSTEM', 'joined', 'STAFF_JOINED'),
        line('3', 'STAFF', 'Moved to   10:00.'),
        line('4', 'PATIENT', 'Thanks'),
        line('5', 'SYSTEM', 'left', 'STAFF_LEFT'),
        line('6', 'PATIENT', 'new question'),
      ],
      ['6'],
    );
    expect(transcript).toBe('Reception: Moved to 10:00.\nPatient: Thanks');
  });
});
