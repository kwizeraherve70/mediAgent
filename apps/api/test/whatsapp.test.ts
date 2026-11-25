import { createHmac } from 'node:crypto';

import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PRIVACY_NOTICE_VERSION, type InboxConversationDetailDto } from '@mediagent/shared';

import { createAgent } from '@/agent/graph';
import { localePacks } from '@/agent/prompts';
import { createAgentServices } from '@/agent/services';
import { splitForWhatsApp, type WhatsAppChannel } from '@/channels/whatsapp';
import { createCheckpointer, type Checkpointer } from '@/infra/checkpointer';
import {
  WhatsAppError,
  type WhatsAppSender,
  type WhatsAppTemplate,
  type WhatsAppText,
} from '@/infra/whatsapp';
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
const SECRET = 'app-secret-for-tests';
const NUMBER_ID = '100200300';
const PHONE = '+250788123456';
const WEBHOOK = '/api/v1/webhooks/whatsapp';

class FakeWhatsApp implements WhatsAppSender {
  texts: WhatsAppText[] = [];
  templates: WhatsAppTemplate[] = [];
  reads: string[] = [];
  failNext: WhatsAppError | null = null;
  private n = 0;
  async sendText(message: WhatsAppText) {
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      throw error;
    }
    this.texts.push(message);
    return { providerMessageId: `wamid.out-${++this.n}` };
  }
  async sendTemplate(message: WhatsAppTemplate) {
    this.templates.push(message);
    return { providerMessageId: `wamid.tpl-${++this.n}` };
  }
  async markRead(_from: string, id: string) {
    this.reads.push(id);
  }
}

let wamid = 0;
function inbound(
  text: string,
  options: {
    from?: string;
    numberId?: string;
    type?: string;
    id?: string;
    /** A BSUID; with `noNumber`, the sender has a username and no visible number. */
    userId?: string;
    noNumber?: boolean;
  } = {},
) {
  const message =
    options.type && options.type !== 'text'
      ? { type: options.type, [options.type]: { id: 'media-1' } }
      : { type: 'text', text: { body: text } };
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: options.numberId ?? NUMBER_ID },
              contacts: [
                {
                  ...(!options.noNumber && { wa_id: (options.from ?? PHONE).slice(1) }),
                  ...(options.userId && { user_id: options.userId }),
                  profile: { name: 'Amina' },
                },
              ],
              messages: [
                {
                  ...(!options.noNumber && { from: (options.from ?? PHONE).slice(1) }),
                  ...(options.userId && { from_user_id: options.userId }),
                  id: options.id ?? `wamid.in-${++wamid}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...message,
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

/** A reply without the privacy notice the first reply of a conversation starts with. */
const answerOf = (body: string | undefined) => body?.split('\n\n').at(-1);

async function until(check: () => boolean | Promise<boolean>, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('condition not met in time');
}

describe('WhatsApp channel', () => {
  let checkpointer: Checkpointer;
  let model: ScriptedChatModel;
  let wa: FakeWhatsApp;
  let ctx: ReturnType<typeof createTestApp>;
  let clock: ReturnType<typeof createTestClock>;
  let channel: WhatsAppChannel;
  let t: Awaited<ReturnType<typeof seedTwoTenants>>;

  beforeAll(async () => {
    checkpointer = await createCheckpointer(testDatabaseUrl());
  });
  afterAll(async () => {
    await checkpointer.close();
  });

  function build(withAgent = true) {
    clock = createTestClock();
    model = new ScriptedChatModel();
    wa = new FakeWhatsApp();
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
      whatsapp: {
        sender: wa,
        appSecret: SECRET,
        verifyToken: 'verify-me',
        register: (c) => {
          channel = c;
        },
      },
    });
  }

  beforeEach(async () => {
    await resetDatabase();
    t = await seedTwoTenants();
    await testPrisma.hospital.update({
      where: { id: t.hospitalA.id },
      data: { whatsappPhoneNumberId: NUMBER_ID },
    });
    build();
  });

  function post(body: unknown, secret = SECRET) {
    const raw = JSON.stringify(body);
    const signature = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
    return request(ctx.app)
      .post(WEBHOOK)
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', signature)
      .send(raw);
  }

  const conversation = () =>
    testPrisma.conversation.findFirstOrThrow({ where: { channel: 'WHATSAPP' } });

  it('answers the verification request only with the right token', async () => {
    const ok = await request(ctx.app)
      .get(WEBHOOK)
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '42' })
      .expect(200);
    expect(ok.text).toBe('42');
    await request(ctx.app)
      .get(WEBHOOK)
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '42' })
      .expect(403);
    const off = createTestApp();
    await request(off.app).get(WEBHOOK).expect(404);
  });

  it('refuses unsigned or wrongly signed deliveries and stores nothing', async () => {
    await post(inbound('Hello'), 'wrong-secret').expect(401);
    await request(ctx.app)
      .post(WEBHOOK)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(inbound('Hello')))
      .expect(401);
    expect(await testPrisma.message.count()).toBe(0);
  });

  it('a new number becomes a patient; the assistant answers on WhatsApp from the hospital number', async () => {
    model.push(callTool('lookupMyAppointments'), say('You have no upcoming appointments.'));
    await post(inbound('Hello, do I have an appointment?')).expect(200);
    // The read receipt goes out right after the reply.
    await until(() => wa.texts.length === 1 && wa.reads.length === 1);

    expect(wa.texts[0]).toMatchObject({ from: NUMBER_ID, to: PHONE });
    expect(answerOf(wa.texts[0]?.body)).toBe('You have no upcoming appointments.');
    const patient = await testPrisma.patient.findFirstOrThrow({ where: { phoneE164: PHONE } });
    expect(patient).toMatchObject({ preferredChannel: 'WHATSAPP', email: null });
    expect(patient.whatsappOptInAt).not.toBeNull();
    const c = await conversation();
    expect(c).toMatchObject({ patientId: patient.id, contactPhone: PHONE, state: 'AI' });
    // The number is the identity: the tool ran for this patient (no sign-in asked).
    const lookup = lastToolResult(model.calls[1]!, 'lookupMyAppointments');
    expect(lookup).toMatchObject({ ok: true });

    const lines = await testPrisma.message.findMany({ orderBy: { createdAt: 'asc' } });
    expect(lines.map((m) => [m.role, m.externalId?.startsWith('wamid.')])).toEqual([
      ['PATIENT', true],
      ['ASSISTANT', true],
    ]);
    expect(wa.reads).toEqual([lines[0]?.externalId]);
    expect(
      await testPrisma.auditLog.count({ where: { action: 'patient.created_from_whatsapp' } }),
    ).toBe(1);
  });

  it('sends the privacy notice once and records consent when the patient writes again', async () => {
    model.push(say('Hello!'), say('Sure.'));
    await post(inbound('Hello')).expect(200);
    await until(() => wa.texts.length === 1);
    const notice = localePacks.en.messaging.privacyNotice.replace(
      '{url}',
      'http://localhost:3000/en/privacy',
    );
    expect(wa.texts[0]?.body).toBe(`${notice}\n\nHello!`);
    const patient = await testPrisma.patient.findFirstOrThrow({ where: { phoneE164: PHONE } });
    expect(patient.privacyConsentAt).toBeNull(); // the notice alone is not consent

    await post(inbound('Thanks, one more question')).expect(200);
    await until(() => wa.texts.length === 2);
    expect(wa.texts[1]?.body).toBe('Sure.'); // no second notice
    const after = await testPrisma.patient.findUniqueOrThrow({ where: { id: patient.id } });
    expect(after.privacyConsentVersion).toBe(PRIVACY_NOTICE_VERSION);
    expect(
      await testPrisma.patientConsent.findMany({ where: { patientId: patient.id } }),
    ).toMatchObject([{ channel: 'WHATSAPP', version: PRIVACY_NOTICE_VERSION }]);
  });

  it('skips the notice for a patient who already agreed', async () => {
    await testPrisma.patient.create({
      data: {
        hospitalId: t.hospitalA.id,
        fullName: 'Agreed Already',
        phoneE164: PHONE,
        privacyConsentVersion: PRIVACY_NOTICE_VERSION,
        privacyConsentAt: new Date(),
      },
    });
    model.push(say('Hello again.'));
    await post(inbound('Hello')).expect(200);
    await until(() => wa.texts.length === 1);
    expect(wa.texts[0]?.body).toBe('Hello again.');
  });

  it('stores a delivery Meta sends twice only once, and answers once', async () => {
    model.push(say('Hello!'));
    const body = inbound('Hi', { id: 'wamid.same' });
    await post(body).expect(200);
    await post(body).expect(200);
    await until(() => wa.texts.length === 1);
    await new Promise((r) => setTimeout(r, 200));
    expect(await testPrisma.message.count({ where: { role: 'PATIENT' } })).toBe(1);
    expect(wa.texts).toHaveLength(1);
  });

  it('links the number to the patient reception registered with it', async () => {
    const walkIn = await testPrisma.patient.create({
      data: { hospitalId: t.hospitalA.id, fullName: 'Jean Walk-in', phoneE164: PHONE },
    });
    model.push(say('Hello Jean!'));
    await post(inbound('Hello')).expect(200);
    await until(() => wa.texts.length === 1);
    expect((await conversation()).patientId).toBe(walkIn.id);
    expect(await testPrisma.patient.count()).toBe(1);
    const updated = await testPrisma.patient.findUniqueOrThrow({ where: { id: walkIn.id } });
    expect(updated.preferredChannel).toBe('WHATSAPP');
    // The patient's name reached the assistant.
    expect(String(model.calls[0]?.[0]?.content)).toContain('Jean Walk-in');
  });

  it('a number shared by several patients goes to reception; nothing personal is shown', async () => {
    for (const name of ['Parent', 'Child']) {
      await testPrisma.patient.create({
        data: { hospitalId: t.hospitalA.id, fullName: name, phoneE164: PHONE },
      });
    }
    model.push(callTool('lookupMyAppointments'), say('A receptionist will confirm who you are.'));
    await post(inbound('Show my appointments')).expect(200);
    await until(() => wa.texts.length === 1);
    const c = await conversation();
    expect(c).toMatchObject({ patientId: null, handoffReason: 'IDENTITY_UNCLEAR' });
    const refusal = lastToolResult(model.calls[1]!, 'lookupMyAppointments') as {
      ok: boolean;
      error: string;
      message: string;
    };
    expect(refusal).toMatchObject({ ok: false, error: 'VERIFICATION_REQUIRED' });
    // WhatsApp has no sign-in box: the model is told reception confirms who it is.
    expect(refusal.message).toContain('receptionist');
    expect(refusal.message).not.toMatch(/sign-in box/);
    expect(String(model.calls[0]?.[0]?.content)).toContain(
      'a receptionist will confirm who they are',
    );
  });

  it('answers photos and voice notes with the text-only note, without the model', async () => {
    await post(inbound('', { type: 'image' })).expect(200);
    await until(() => wa.texts.length === 1);
    expect(model.calls).toHaveLength(0);
    expect(answerOf(wa.texts[0]?.body)).toBe(localePacks.en.messaging.textOnly);
    const stored = await testPrisma.message.findFirstOrThrow({ where: { role: 'PATIENT' } });
    expect(stored.content).toBe('[image]');
  });

  it('ignores messages to a number no hospital has', async () => {
    await post(inbound('Hello', { numberId: '999' })).expect(200);
    expect(await testPrisma.conversation.count()).toBe(0);
  });

  it('reception takes over: notes and replies go out on WhatsApp, only within 24 hours', async () => {
    model.push(say('Hello!'));
    await post(inbound('Hello')).expect(200);
    await until(() => wa.texts.length === 1);
    const c = await conversation();
    const staff = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    const base = `/api/v1/hospitals/${t.hospitalA.id}/conversations/${c.id}`;

    await staff.post(`${base}/takeover`).expect(200);
    expect(wa.texts.at(-1)?.body).toBe(localePacks.en.messaging.staffJoined);
    const reply = await staff.post(`${base}/messages`, { text: 'Hi, this is reception.' });
    expect(reply.status).toBe(201);
    expect(wa.texts.at(-1)).toMatchObject({ to: PHONE, body: 'Hi, this is reception.' });
    expect(reply.body.deliveryError).toBeNull();

    // While reception answers, the assistant stays quiet.
    await post(inbound('Thanks')).expect(200);
    await new Promise((r) => setTimeout(r, 200));
    expect(model.calls).toHaveLength(1);

    const detail = (await staff.get(base).expect(200)).body as InboxConversationDetailDto;
    expect(detail.conversation).toMatchObject({ contactPhone: PHONE, channel: 'WHATSAPP' });
    expect(new Date(detail.conversation.replyWindowClosesAt!).getTime()).toBeGreaterThan(
      clock.now().getTime() + 23 * 3600_000,
    );

    clock.advanceSeconds(25 * 3600);
    const late = await staff.post(`${base}/messages`, { text: 'Are you still there?' });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('WHATSAPP_WINDOW_CLOSED');
    // A system note outside the window is skipped, not an error.
    const sent = wa.texts.length;
    await staff.post(`${base}/handback`).expect(200);
    expect(wa.texts).toHaveLength(sent);
  });

  it('records send failures on the line, including failures Meta reports later', async () => {
    model.push(say('Hello!'));
    wa.failNext = new WhatsAppError('WhatsApp 400 (131026): Message undeliverable', true, 131026);
    await post(inbound('Hello')).expect(200);
    await until(async () =>
      Boolean(
        (await testPrisma.message.findFirst({ where: { role: 'ASSISTANT' } }))?.deliveryError,
      ),
    );

    model.push(say('Second answer'));
    await post(inbound('Again')).expect(200);
    // The line's WhatsApp id is stored right after the send returns.
    await until(async () =>
      Boolean(
        (await testPrisma.message.findFirst({ where: { content: 'Second answer' } }))?.externalId,
      ),
    );
    const sent = await testPrisma.message.findFirstOrThrow({
      where: { role: 'ASSISTANT', content: 'Second answer' },
    });
    await post({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: NUMBER_ID },
                statuses: [
                  {
                    id: sent.externalId,
                    status: 'failed',
                    errors: [
                      { code: 131049, title: 'Not delivered to maintain healthy ecosystem' },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    }).expect(200);
    const failed = await testPrisma.message.findUniqueOrThrow({ where: { id: sent.id } });
    expect(failed.deliveryError).toContain('131049');
  });

  it('without the assistant, tells the patient once and alerts reception', async () => {
    build(false);
    await post(inbound('Hello')).expect(200);
    await until(() => wa.texts.length === 1);
    await post(inbound('Hello?')).expect(200);
    await new Promise((r) => setTimeout(r, 200));
    expect(wa.texts.map((m) => m.body)).toEqual([localePacks.en.messaging.unavailable]);
    expect((await conversation()).handoffReason).toBe('ASSISTANT_UNAVAILABLE');
  });

  it('the sweep answers a conversation a stopped process left unanswered', async () => {
    const { createConversationsService } = await import('@/modules/conversations/service');
    const conversations = createConversationsService({ prisma: testPrisma, clock: clock.now });
    await conversations.receiveWhatsApp(t.hospitalA.id, {
      contactPhone: PHONE,
      contactUserId: null,
      patientId: null,
      locale: null,
      defaultLocale: 'en',
      externalId: 'wamid.orphan',
      content: 'Is anyone there?',
    });
    await channel.sweep();
    expect(wa.texts).toHaveLength(0); // not quiet long enough yet
    model.push(say('Yes, I am here.'));
    clock.advanceSeconds(30);
    await channel.sweep();
    expect(wa.texts.map((m) => answerOf(m.body))).toEqual(['Yes, I am here.']);
  });

  it('a WhatsApp username without a number: answered by BSUID, reception confirms who it is', async () => {
    model.push(callTool('lookupMyAppointments'), say('A receptionist will confirm who you are.'));
    await post(inbound('My appointments?', { userId: 'RW.111', noNumber: true })).expect(200);
    await until(() => wa.texts.length === 1);
    expect(wa.texts[0]).toMatchObject({ from: NUMBER_ID, to: 'RW.111' });
    const c = await conversation();
    expect(c).toMatchObject({
      contactPhone: null,
      contactUserId: 'RW.111',
      patientId: null,
      handoffReason: 'IDENTITY_UNCLEAR',
    });
    expect(await testPrisma.patient.count()).toBe(0); // never created without a number
    expect(lastToolResult(model.calls[1]!, 'lookupMyAppointments')).toMatchObject({
      error: 'VERIFICATION_REQUIRED',
    });

    // Reception links the chat to the patient; the assistant then acts for them.
    const known = await testPrisma.patient.create({
      data: { hospitalId: t.hospitalA.id, fullName: 'Grace', email: 'grace@patient.test' },
    });
    const staff = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    const base = `/api/v1/hospitals/${t.hospitalA.id}/conversations/${c.id}`;
    const linked = await staff.post(`${base}/patient`, { patientId: known.id }).expect(200);
    expect(linked.body.conversation).toMatchObject({
      patient: { id: known.id, name: 'Grace' },
      handoffReason: null,
    });
    const updated = await testPrisma.patient.findUniqueOrThrow({ where: { id: known.id } });
    expect(updated).toMatchObject({ whatsappUserId: 'RW.111', preferredChannel: 'WHATSAPP' });
    expect(updated.whatsappOptInAt).not.toBeNull();
    expect(
      await testPrisma.auditLog.count({ where: { action: 'conversation.patient_linked' } }),
    ).toBe(1);

    model.push(callTool('lookupMyAppointments'), say('You have no appointments, Grace.'));
    await post(inbound('And now?', { userId: 'RW.111', noNumber: true })).expect(200);
    await until(() => wa.texts.length === 2);
    expect(lastToolResult(model.calls.at(-1)!, 'lookupMyAppointments')).toMatchObject({ ok: true });

    // Next time the same BSUID is recognised without reception.
    await staff.post(`${base}/close`).expect(200);
    model.push(say('Hello again Grace.'));
    await post(inbound('Hi', { userId: 'RW.111', noNumber: true })).expect(200);
    await until(() => wa.texts.some((m) => m.body === 'Hello again Grace.'));
    const reopened = await testPrisma.conversation.findFirstOrThrow({
      where: { channel: 'WHATSAPP', state: 'AI' },
    });
    expect(reopened).toMatchObject({ patientId: known.id, handoffReason: null });
  });

  it('only links a patient of the same hospital', async () => {
    model.push(say('Hello'));
    await post(inbound('Hello', { userId: 'RW.222', noNumber: true })).expect(200);
    await until(() => wa.texts.length === 1);
    const foreign = await testPrisma.patient.create({
      data: { hospitalId: t.hospitalB.id, fullName: 'Other', email: 'other@b.test' },
    });
    const staff = asUser(ctx.app, (await loginStaff(ctx.app, 'reception@a.test')).accessToken);
    const c = await conversation();
    await staff
      .post(`/api/v1/hospitals/${t.hospitalA.id}/conversations/${c.id}/patient`, {
        patientId: foreign.id,
      })
      .expect(404);
    expect((await conversation()).patientId).toBeNull();
  });

  it('follows WhatsApp when a user gets a new BSUID', async () => {
    model.push(say('Hello'));
    await post(inbound('Hello', { userId: 'RW.333', noNumber: true })).expect(200);
    await until(() => wa.texts.length === 1);
    await post({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: NUMBER_ID },
                messages: [
                  {
                    id: 'wamid.system-1',
                    type: 'system',
                    system: {
                      type: 'user_changed_user_id',
                      user_id: 'RW.444',
                      previous_user_id: 'RW.333',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    }).expect(200);
    expect((await conversation()).contactUserId).toBe('RW.444');
    model.push(say('Still here'));
    await post(inbound('Again', { userId: 'RW.444', noNumber: true })).expect(200);
    await until(() => wa.texts.length === 2);
    expect(await testPrisma.conversation.count()).toBe(1);
    expect(await testPrisma.message.count({ where: { content: { startsWith: '[' } } })).toBe(0);
  });

  it('remembers the BSUID of a sender who shows both', async () => {
    model.push(say('Hello'));
    await post(inbound('Hello', { userId: 'RW.555' })).expect(200);
    await until(() => wa.texts.length === 1);
    expect(wa.texts[0]?.to).toBe(PHONE); // the number wins when there is one
    const patient = await testPrisma.patient.findFirstOrThrow({ where: { phoneE164: PHONE } });
    expect(patient.whatsappUserId).toBe('RW.555');
    expect((await conversation()).contactUserId).toBe('RW.555');
  });

  it('applies a failure Meta reports before the reply’s id is stored', async () => {
    // The fake's first send returns `wamid.out-1`; its failure arrives first.
    await post({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: NUMBER_ID },
                statuses: [
                  {
                    id: 'wamid.out-1',
                    status: 'failed',
                    errors: [{ code: 131026, title: 'Undeliverable' }],
                  },
                ],
              },
            },
          ],
        },
      ],
    }).expect(200);
    expect(await testPrisma.whatsAppFailedStatus.count()).toBe(1);
    model.push(say('Hello'));
    await post(inbound('Hello')).expect(200);
    await until(async () =>
      Boolean((await testPrisma.message.findFirst({ where: { role: 'ASSISTANT' } }))?.externalId),
    );
    const reply = await testPrisma.message.findFirstOrThrow({ where: { role: 'ASSISTANT' } });
    expect(reply).toMatchObject({ externalId: 'wamid.out-1' });
    expect(reply.deliveryError).toContain('131026');
    expect(await testPrisma.whatsAppFailedStatus.count()).toBe(0);

    // Unclaimed failures are swept after a day.
    await testPrisma.whatsAppFailedStatus.create({
      data: {
        externalId: 'wamid.unknown',
        error: 'x',
        receivedAt: new Date(Date.now() - 2 * 86_400_000),
      },
    });
    await channel.sweep();
    expect(await testPrisma.whatsAppFailedStatus.count()).toBe(0);
  });

  it('admins set the hospital number; it is unique and digits only', async () => {
    const admin = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@b.test')).accessToken);
    const path = `/api/v1/hospitals/${t.hospitalB.id}`;
    await admin.patch(path, { whatsappPhoneNumberId: 'abc' }).expect(400);
    await admin.patch(path, { whatsappPhoneNumberId: NUMBER_ID }).expect(409);
    const set = await admin.patch(path, { whatsappPhoneNumberId: '555666777' }).expect(200);
    expect(set.body.whatsappPhoneNumberId).toBe('555666777');
    const cleared = await admin.patch(path, { whatsappPhoneNumberId: '' }).expect(200);
    expect(cleared.body.whatsappPhoneNumberId).toBeNull();
  });
});

describe('splitForWhatsApp', () => {
  it('keeps short replies whole and splits long ones at line breaks', () => {
    expect(splitForWhatsApp('Hello')).toEqual(['Hello']);
    const parts = splitForWhatsApp(`${'a'.repeat(30)}\n${'b'.repeat(30)}`, 40);
    expect(parts).toEqual(['a'.repeat(30), 'b'.repeat(30)]);
    expect(splitForWhatsApp('x'.repeat(100), 40).map((p) => p.length)).toEqual([40, 40, 20]);
  });
});
