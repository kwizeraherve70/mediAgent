import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { ChatStreamEvent } from '@mediagent/shared';

import { createAgent } from '@/agent/graph';
import { localePacks } from '@/agent/prompts';
import { createAgentServices } from '@/agent/services';
import { createCheckpointer, type Checkpointer } from '@/infra/checkpointer';
import { createConversationsService } from '@/modules/conversations/service';

import {
  createTestApp,
  createTestClock,
  loginPatient,
  loginStaff,
  resetDatabase,
  seedTwoTenants,
  testPrisma,
} from './helpers';
import { callTool, say, ScriptedChatModel } from './scripted-model';
import { testDatabaseUrl } from './setup/database-url';

const logger = pino({ level: 'silent' });
const CHAT = '/api/v1/public/hospitals/hospital-a/chat';

/** Parses a text/event-stream body into its events. */
function parseEvents(body: string): ChatStreamEvent[] {
  return body
    .split('\n\n')
    .map((block) => block.split('\n').find((line) => line.startsWith('data: ')))
    .filter((line): line is string => Boolean(line))
    .map((line) => JSON.parse(line.slice('data: '.length)) as ChatStreamEvent);
}

describe('web chat API', () => {
  let checkpointer: Checkpointer;
  let model: ScriptedChatModel;
  let ctx: ReturnType<typeof createTestApp>;
  let clock: ReturnType<typeof createTestClock>;
  let t: Awaited<ReturnType<typeof seedTwoTenants>>;

  beforeAll(async () => {
    checkpointer = await createCheckpointer(testDatabaseUrl());
  });
  afterAll(async () => {
    await checkpointer.close();
  });

  beforeEach(async () => {
    await resetDatabase();
    t = await seedTwoTenants();
    clock = createTestClock();
    model = new ScriptedChatModel();
    const agent = createAgent({
      models: { primary: model, fallback: null },
      services: createAgentServices({
        prisma: testPrisma,
        clock: clock.now,
        logger,
        signalOutbox: () => undefined,
      }),
      checkpointer: checkpointer.saver,
      logger,
      clock: clock.now,
    });
    ctx = createTestApp({ agent, clock: clock.now });
  });

  async function start(locale = 'en', token?: string) {
    const req = request(ctx.app).post(`${CHAT}/conversations`).send({ locale });
    if (token) req.set('Authorization', `Bearer ${token}`);
    const res = await req.expect(201);
    return res.body as { conversation: { id: string }; visitorToken: string };
  }

  async function send(
    chat: { conversation: { id: string }; visitorToken: string },
    text: string,
    token?: string,
  ) {
    const req = request(ctx.app)
      .post(`${CHAT}/conversations/${chat.conversation.id}/messages`)
      .set('x-visitor-token', chat.visitorToken)
      .send({ text })
      .buffer(true)
      .parse((res, done) => {
        let body = '';
        res.on('data', (chunk: Buffer) => (body += chunk.toString()));
        res.on('end', () => done(null, body));
      });
    if (token) req.set('Authorization', `Bearer ${token}`);
    const res = await req;
    const raw = res.body as string;
    return res.status === 200
      ? { status: res.status, events: parseEvents(raw), body: null }
      : { status: res.status, events: [], body: JSON.parse(raw) as { error: { code: string } } };
  }

  it('is switched off without a model', async () => {
    const off = createTestApp();
    const res = await request(off.app).post(`${CHAT}/conversations`).send({}).expect(503);
    expect(res.body.error.code).toBe('AGENT_UNAVAILABLE');
  });

  it('streams a turn: accepted, progress, reply, done — and stores both messages', async () => {
    model.push(callTool('findDepartments'), say('We have no departments listed yet.'));
    const chat = await start();
    const { status, events } = await send(chat, 'Which departments do you have?');
    expect(status).toBe(200);
    expect(events.map((e) => e.type)).toEqual(['accepted', 'progress', 'reply', 'done']);
    expect(events[1]).toEqual({ type: 'progress', tool: 'findDepartments' });
    const reply = events[2] as Extract<ChatStreamEvent, { type: 'reply' }>;
    expect(reply.message).toMatchObject({
      role: 'ASSISTANT',
      content: 'We have no departments listed yet.',
    });
    expect(reply.emergency).toBe(false);

    const stored = await testPrisma.message.findMany({ orderBy: { createdAt: 'asc' } });
    expect(stored.map((m) => [m.role, m.content])).toEqual([
      ['PATIENT', 'Which departments do you have?'],
      ['ASSISTANT', 'We have no departments listed yet.'],
    ]);
    expect(stored[1]?.toolCalls).toEqual([{ name: 'findDepartments', args: {}, ok: true }]);

    const history = await request(ctx.app)
      .get(`${CHAT}/conversations/${chat.conversation.id}/messages`)
      .set('x-visitor-token', chat.visitorToken)
      .expect(200);
    expect(history.body.messages.map((m: { role: string }) => m.role)).toEqual([
      'PATIENT',
      'ASSISTANT',
    ]);
  });

  it('only the visitor token holder can read or write, and only at that hospital', async () => {
    const chat = await start();
    const path = `${CHAT}/conversations/${chat.conversation.id}/messages`;
    expect((await request(ctx.app).get(path).expect(401)).body.error.code).toBe(
      'VISITOR_TOKEN_REQUIRED',
    );
    await request(ctx.app).get(path).set('x-visitor-token', 'wrong').expect(404);
    await request(ctx.app)
      .get(
        `/api/v1/public/hospitals/hospital-b/chat/conversations/${chat.conversation.id}/messages`,
      )
      .set('x-visitor-token', chat.visitorToken)
      .expect(404);
    // A valid token for a different conversation does not open this one.
    const other = await start();
    await request(ctx.app).get(path).set('x-visitor-token', other.visitorToken).expect(404);
  });

  it('treats a visitor as unverified, and links the conversation once they sign in', async () => {
    const chat = await start();
    model.push(callTool('lookupMyAppointments'), say('Please sign in first.'));
    const first = await send(chat, 'Show my appointments');
    const reply = first.events.find((e) => e.type === 'reply') as Extract<
      ChatStreamEvent,
      { type: 'reply' }
    >;
    expect(reply.ui.needsVerification).toBe(true);
    expect(reply.conversation.signedIn).toBe(false);

    const { accessToken, patientId } = await loginPatient(ctx, 'hospital-a', 'amina@patient.test');
    model.push(callTool('lookupMyAppointments'), say('You have no upcoming appointments.'));
    const second = await send(chat, 'Signed in now', accessToken);
    const signedIn = second.events.find((e) => e.type === 'reply') as Extract<
      ChatStreamEvent,
      { type: 'reply' }
    >;
    expect(signedIn.ui.needsVerification).toBeUndefined();
    expect(signedIn.conversation.signedIn).toBe(true);
    expect((await testPrisma.conversation.findFirstOrThrow()).patientId).toBe(patientId);

    // Another patient cannot use the conversation, even with its visitor token.
    const intruder = await loginPatient(ctx, 'hospital-a', 'intruder@patient.test');
    const blocked = await send(chat, 'hi', intruder.accessToken);
    expect(blocked.status).toBe(403);
  });

  it('a patient of another hospital, or staff, does not become the chat patient', async () => {
    const chat = await start();
    const otherHospital = await loginPatient(ctx, 'hospital-b', 'amina@patient.test');
    model.push(say('Hello'));
    await send(chat, 'hi', otherHospital.accessToken);
    const staff = await loginStaff(ctx.app, 'reception@a.test');
    model.push(say('Hello'));
    await send(chat, 'hi', staff.accessToken);
    expect((await testPrisma.conversation.findFirstOrThrow()).patientId).toBeNull();
  });

  it('answers one message at a time per conversation', async () => {
    const chat = await start();
    const conversations = createConversationsService({ prisma: testPrisma, clock: clock.now });
    const release = await conversations.lockTurn(t.hospitalA.id, chat.conversation.id);
    const busy = await send(chat, 'hello?');
    expect(busy.status).toBe(409);
    expect(busy.body?.error.code).toBe('TURN_IN_PROGRESS');

    await release!();
    model.push(say('Hi!'));
    expect((await send(chat, 'hello?')).status).toBe(200);
    model.push(say('Again!'));
    expect((await send(chat, 'and again')).status).toBe(200); // released after each turn
  });

  it('handles emergency language without the model and flags the conversation', async () => {
    const chat = await start('fr');
    const { events } = await send(chat, "Mon père ne respire plus, c'est une urgence");
    const reply = events.find((e) => e.type === 'reply') as Extract<
      ChatStreamEvent,
      { type: 'reply' }
    >;
    expect(model.calls).toHaveLength(0);
    expect(reply).toMatchObject({
      emergency: true,
      message: { content: localePacks.fr.texts.emergency },
      conversation: { handoffRequested: true },
    });
  });

  it('stays quiet while a receptionist handles the conversation', async () => {
    const chat = await start();
    await testPrisma.conversation.update({
      where: { id: chat.conversation.id },
      data: { state: 'HUMAN' },
    });
    const { events } = await send(chat, 'Are you there?');
    expect(events.map((e) => e.type)).toEqual(['accepted', 'waiting', 'done']);
    expect(model.calls).toHaveLength(0);
    expect(await testPrisma.message.count({ where: { role: 'PATIENT' } })).toBe(1);
  });

  it('refuses empty and over-long messages, and closed conversations', async () => {
    const chat = await start();
    expect((await send(chat, '   ')).status).toBe(400);
    expect((await send(chat, 'x'.repeat(1001))).status).toBe(400);
    await testPrisma.conversation.update({
      where: { id: chat.conversation.id },
      data: { state: 'CLOSED' },
    });
    expect((await send(chat, 'hello')).status).toBe(409);
    expect(await testPrisma.message.count()).toBe(0);
  });

  it('shows the fallback when the model fails, and keeps working', async () => {
    const chat = await start();
    model.push(new Error('provider down'));
    const failed = await send(chat, 'hello');
    const reply = failed.events.find((e) => e.type === 'reply') as Extract<
      ChatStreamEvent,
      { type: 'reply' }
    >;
    expect(reply.message.content).toBe(localePacks.en.texts.fallback);
    model.push(say('Hello again!'));
    const ok = await send(chat, 'hello?');
    expect(ok.events.some((e) => e.type === 'reply')).toBe(true);
  });
});
