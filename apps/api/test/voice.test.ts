import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createAgent } from '@/agent/graph';
import { localePacks } from '@/agent/prompts';
import { createAgentServices } from '@/agent/services';
import { signCallToken, verifyCallToken } from '@/channels/voice';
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
import { callTool, lastToolResult, say, ScriptedChatModel } from './scripted-model';
import { testDatabaseUrl } from './setup/database-url';

const logger = pino({ level: 'silent' });
const SECRET = 'vapi-secret-for-tests-0123456789';
const LINE = 'vapi-line-a1';
const CALLER = '+250788100001';
const RECEPTION = '+250788000999';
const WEBHOOK = '/api/v1/webhooks/vapi';

interface Chunk {
  choices: {
    delta: {
      content?: string;
      role?: string;
      tool_calls?: { function: { name: string; arguments: string } }[];
    };
    finish_reason: string | null;
  }[];
}

function parseStream(body: string) {
  const lines = body
    .split('\n\n')
    .map((b) => b.trim())
    .filter((b) => b.startsWith('data: '))
    .map((b) => b.slice('data: '.length));
  const done = lines.at(-1) === '[DONE]';
  const chunks = lines.filter((l) => l !== '[DONE]').map((l) => JSON.parse(l) as Chunk);
  const deltas = chunks.flatMap((c) => c.choices);
  return {
    done,
    text: deltas.map((d) => d.delta.content ?? '').join(''),
    toolCalls: deltas.flatMap((d) => d.delta.tool_calls ?? []),
    finish: deltas
      .map((d) => d.finish_reason)
      .filter(Boolean)
      .at(-1),
  };
}

describe('voice channel (Vapi)', () => {
  let checkpointer: Checkpointer;
  let model: ScriptedChatModel;
  let ctx: ReturnType<typeof createTestApp>;
  let t: Awaited<ReturnType<typeof seedTwoTenants>>;

  beforeAll(async () => {
    checkpointer = await createCheckpointer(testDatabaseUrl());
  });
  afterAll(async () => {
    await checkpointer.close();
  });

  function build(withAgent = true) {
    const clock = createTestClock();
    model = new ScriptedChatModel();
    const events = createLocalConversationEvents();
    const agent = withAgent
      ? createAgent({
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
        })
      : null;
    ctx = createTestApp({
      agent,
      clock: clock.now,
      conversationEvents: events,
      voice: {
        webhookSecret: SECRET,
        publicApiUrl: 'https://api.example.test/',
        voice: { provider: 'openai', voiceId: 'alloy' },
        transcriber: { provider: 'deepgram', model: 'nova-3', language: 'multi' },
      },
    });
  }

  beforeEach(async () => {
    await resetDatabase();
    t = await seedTwoTenants();
    await testPrisma.hospital.update({
      where: { id: t.hospitalA.id },
      data: { vapiPhoneNumberId: LINE, voiceTransferNumber: RECEPTION },
    });
    build();
  });

  const event = (message: object, auth: Record<string, string> = { 'X-Vapi-Secret': SECRET }) =>
    request(ctx.app).post(WEBHOOK).set(auth).send({ message });

  async function startCall(callId = 'call-1', caller = CALLER, line = LINE) {
    const res = await event({
      type: 'assistant-request',
      call: { id: callId, phoneNumberId: line, customer: { number: caller } },
    }).expect(200);
    return res.body as {
      error?: string;
      assistant?: { model: { url: string; tools?: object[] }; firstMessage: string };
    };
  }

  async function say_(url: string, text: string, stream = true) {
    const path = new URL(url).pathname;
    const res = await request(ctx.app)
      .post(`${path}/chat/completions`)
      .send({ model: 'x', stream, messages: [{ role: 'user', content: text }] })
      .buffer(true)
      .parse((r, done) => {
        let body = '';
        r.on('data', (c: Buffer) => (body += c.toString()));
        r.on('end', () => done(null, body));
      });
    return { status: res.status, raw: res.body as string };
  }

  const conversation = () =>
    testPrisma.conversation.findFirstOrThrow({ where: { channel: 'VOICE' } });

  it('accepts Vapi only with the shared secret, as a header or a Bearer token', async () => {
    await event({ type: 'status-update' }, {}).expect(401);
    await event({ type: 'status-update' }, { 'X-Vapi-Secret': 'wrong' }).expect(401);
    await event({ type: 'status-update' }, { Authorization: `Bearer ${SECRET}` }).expect(200);
    const off = createTestApp();
    await request(off.app).post(WEBHOOK).send({}).expect(404);
  });

  it('answers a call with our assistant behind a signed per-call URL', async () => {
    const { assistant } = await startCall();
    const c = await conversation();
    expect(c).toMatchObject({ contactPhone: CALLER, externalCallId: 'call-1', state: 'AI' });
    expect(assistant?.firstMessage).toContain('Hospital A');
    expect(assistant?.firstMessage).toContain(localePacks.en.voice.privacy);
    const url = assistant!.model.url;
    expect(url.startsWith('https://api.example.test/api/v1/voice/llm/')).toBe(true);
    expect(url).not.toContain('?');
    expect(verifyCallToken(url.split('/').at(-1)!, SECRET)).toBe(c.id);
    expect(assistant!.model).toMatchObject({
      provider: 'custom-llm',
      tools: [{ type: 'transferCall', destinations: [{ type: 'number', number: RECEPTION }] }],
    });
    // Vapi asking again for the same call gets the same conversation.
    await startCall();
    expect(await testPrisma.conversation.count()).toBe(1);
    // A line no hospital owns is refused.
    expect((await startCall('call-x', CALLER, 'unknown-line')).error).toBeTruthy();
  });

  it('refuses a forged or foreign call token', async () => {
    const { assistant } = await startCall();
    const url = assistant!.model.url;
    const forged = url.replace(/\.[^.]+$/, '.AAAA');
    expect((await say_(forged, 'hello')).status).toBe(401);
    const otherId = signCallToken('00000000-0000-7000-8000-000000000000', 'another-secret');
    expect((await say_(`https://x/api/v1/voice/llm/${otherId}`, 'hello')).status).toBe(401);
  });

  it('streams a spoken answer and keeps the transcript', async () => {
    model.push(callTool('findDepartments'), say('We have no departments listed yet.'));
    const { assistant } = await startCall();
    const reply = parseStream((await say_(assistant!.model.url, 'Which departments?')).raw);
    expect(reply).toMatchObject({
      done: true,
      text: 'We have no departments listed yet.',
      finish: 'stop',
      toolCalls: [],
    });
    const lines = await testPrisma.message.findMany({ orderBy: { createdAt: 'asc' } });
    expect(lines.map((m) => m.role)).toEqual(['PATIENT', 'ASSISTANT']);
    expect(lines[1]?.toolCalls).toEqual([{ name: 'findDepartments', args: {}, ok: true }]);
    // The voice prompt is in force.
    expect(String(model.calls[0]?.[0]?.content)).toContain('This is a phone call');
  });

  it('confirms the caller by name before anything personal', async () => {
    await testPrisma.patient.create({
      data: { hospitalId: t.hospitalA.id, fullName: 'Peter Patient', phoneE164: CALLER },
    });
    model.push(
      callTool('confirmCallerName', { fullName: 'Peter Patient' }),
      callTool('lookupMyAppointments'),
      say('Thank you Peter, you have no upcoming appointments.'),
    );
    const { assistant } = await startCall();
    await say_(assistant!.model.url, 'This is Peter Patient, what are my appointments?');
    expect(model.boundTools).toContain('confirmCallerName');
    expect(lastToolResult(model.calls.at(-1)!, 'lookupMyAppointments')).toMatchObject({ ok: true });
    expect((await conversation()).patientId).not.toBeNull();
    // Confirmed after hearing the notice in the greeting: recorded as consent.
    expect(await testPrisma.patientConsent.findMany()).toMatchObject([{ channel: 'VOICE' }]);
  });

  it('a stranger cannot reach anyone’s bookings', async () => {
    model.push(callTool('lookupMyAppointments'), say('I can connect you with reception.'));
    const { assistant } = await startCall('call-2', '+250788555000');
    await say_(assistant!.model.url, 'What are my appointments?');
    const refusal = lastToolResult(model.calls.at(-1)!, 'lookupMyAppointments') as {
      error: string;
      message: string;
    };
    expect(refusal.error).toBe('VERIFICATION_REQUIRED');
    expect(refusal.message).toMatch(/reception/);
    expect((await conversation()).patientId).toBeNull();
  });

  it('transfers to reception when a person is needed', async () => {
    model.push(callTool('requestHuman', { reason: 'PATIENT_REQUEST' }), say('Connecting you now.'));
    const { assistant } = await startCall();
    const reply = parseStream((await say_(assistant!.model.url, 'I want a person')).raw);
    expect(reply.finish).toBe('tool_calls');
    expect(reply.toolCalls).toHaveLength(1);
    expect(reply.toolCalls[0]?.function.name).toBe('transferCall');
    expect(JSON.parse(reply.toolCalls[0]!.function.arguments)).toEqual({ destination: RECEPTION });
    expect((await conversation()).handoffReason).toBe('PATIENT_REQUEST');
  });

  it('promises a callback when the hospital has no transfer number', async () => {
    await testPrisma.hospital.update({
      where: { id: t.hospitalA.id },
      data: { voiceTransferNumber: null },
    });
    model.push(callTool('requestHuman', { reason: 'PATIENT_REQUEST' }), say('Of course.'));
    const { assistant } = await startCall();
    expect(assistant!.model.tools).toBeUndefined();
    const reply = parseStream((await say_(assistant!.model.url, 'I want a person')).raw);
    expect(reply.toolCalls).toEqual([]);
    expect(reply.text).toContain(localePacks.en.voice.callback);
  });

  it('emergency language: guidance and transfer, without the model', async () => {
    const { assistant } = await startCall();
    const reply = parseStream(
      (await say_(assistant!.model.url, "My father can't breathe, it's an emergency")).raw,
    );
    expect(model.calls).toHaveLength(0);
    expect(reply.text).toBe(localePacks.en.texts.emergency);
    expect(reply.toolCalls[0]?.function.name).toBe('transferCall');
    expect((await conversation()).handoffReason).toBe('EMERGENCY');
  });

  it('Kinyarwanda: no voice support yet, so the caller goes to reception', async () => {
    const { assistant } = await startCall();
    const reply = parseStream(
      (await say_(assistant!.model.url, 'Muraho, ndashaka gahunda kwa muganga w’amenyo')).raw,
    );
    expect(model.calls).toHaveLength(0);
    expect(reply.text).toContain(localePacks.rw.voice.transferring);
    expect(reply.toolCalls[0]?.function.name).toBe('transferCall');
    expect((await conversation()).handoffReason).toBe('LANGUAGE_UNSUPPORTED');
  });

  it('answers non-streamed requests too', async () => {
    model.push(say('Hello there.'));
    const { assistant } = await startCall();
    const res = await say_(assistant!.model.url, 'Hello', false);
    expect(JSON.parse(res.raw)).toMatchObject({
      object: 'chat.completion',
      choices: [{ message: { role: 'assistant', content: 'Hello there.' }, finish_reason: 'stop' }],
    });
  });

  it('closes the conversation when the call ends, once', async () => {
    await startCall();
    await event({ type: 'status-update', status: 'in-progress', call: { id: 'call-1' } });
    expect((await conversation()).state).toBe('AI');
    await event({ type: 'end-of-call-report', call: { id: 'call-1' } }).expect(200);
    await event({ type: 'status-update', status: 'ended', call: { id: 'call-1' } }).expect(200);
    expect((await conversation()).state).toBe('CLOSED');
    expect(await testPrisma.message.count({ where: { event: 'CALL_ENDED' } })).toBe(1);
  });

  it('gives Vapi the reception number when it asks where to transfer', async () => {
    await startCall();
    const res = await event({ type: 'transfer-destination-request', call: { id: 'call-1' } });
    expect(res.body).toMatchObject({ destination: { type: 'number', number: RECEPTION } });
  });

  it('a call cannot be taken over in the inbox', async () => {
    await startCall();
    const staff = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    const c = await conversation();
    const res = await staff.post(
      `/api/v1/hospitals/${t.hospitalA.id}/conversations/${c.id}/takeover`,
    );
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VOICE_TAKEOVER_UNSUPPORTED');
  });

  it('admins set the Vapi line and a valid transfer number', async () => {
    const admin = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@b.test')).accessToken);
    const path = `/api/v1/hospitals/${t.hospitalB.id}`;
    await admin.patch(path, { voiceTransferNumber: '0788000999' }).expect(400);
    await admin.patch(path, { vapiPhoneNumberId: LINE }).expect(409);
    const set = await admin
      .patch(path, { vapiPhoneNumberId: 'vapi-line-b1', voiceTransferNumber: '+250788000111' })
      .expect(200);
    expect(set.body).toMatchObject({
      vapiPhoneNumberId: 'vapi-line-b1',
      voiceTransferNumber: '+250788000111',
    });
  });
});
