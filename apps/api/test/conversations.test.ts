import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createCheckpointer, type Checkpointer } from '@/infra/checkpointer';
import { sha256 } from '@/lib/crypto';
import { createConversationsService } from '@/modules/conversations/service';

import { createTestClock, resetDatabase, seedTwoTenants, testPrisma } from './helpers';
import { testDatabaseUrl } from './setup/database-url';

type Tenants = Awaited<ReturnType<typeof seedTwoTenants>>;

async function patientIn(hospitalId: string, email: string) {
  return testPrisma.patient.create({ data: { hospitalId, email, fullName: 'Chat Patient' } });
}

describe('conversations', () => {
  let t: Tenants;
  let clock: ReturnType<typeof createTestClock>;
  let service: ReturnType<typeof createConversationsService>;

  beforeEach(async () => {
    await resetDatabase();
    t = await seedTwoTenants();
    clock = createTestClock();
    service = createConversationsService({ prisma: testPrisma, clock: clock.now });
  });

  it('starts a web chat whose visitor token is stored only as a hash', async () => {
    const { conversation, visitorToken } = await service.startWeb(t.hospitalA.id, {
      locale: 'rw',
    });
    expect(conversation).toMatchObject({ channel: 'WEB', state: 'AI', locale: 'rw' });
    expect(conversation.patientId).toBeNull();
    expect(visitorToken.length).toBeGreaterThanOrEqual(40);
    expect(conversation.visitorTokenHash).toBe(sha256(visitorToken));
    expect(conversation.visitorTokenHash).not.toContain(visitorToken);

    expect((await service.findByVisitorToken(t.hospitalA.id, visitorToken))?.id).toBe(
      conversation.id,
    );
    // The same token means nothing in another hospital, and a wrong token finds nothing.
    expect(await service.findByVisitorToken(t.hospitalB.id, visitorToken)).toBeNull();
    expect(await service.findByVisitorToken(t.hospitalA.id, `${visitorToken}x`)).toBeNull();
  });

  it('keeps messages in order and moves the last-activity time', async () => {
    const { conversation } = await service.startWeb(t.hospitalA.id, { locale: 'en' });
    await service.addMessage(t.hospitalA.id, conversation.id, {
      role: 'PATIENT',
      content: '  I need a dentist  ',
    });
    clock.advanceSeconds(5);
    await service.addMessage(t.hospitalA.id, conversation.id, {
      role: 'ASSISTANT',
      content: 'Here are the times.',
      toolCalls: [{ name: 'findDepartments', args: {}, ok: true }],
    });

    const history = await service.history(t.hospitalA.id, conversation.id);
    expect(history.map((m) => [m.role, m.content])).toEqual([
      ['PATIENT', 'I need a dentist'],
      ['ASSISTANT', 'Here are the times.'],
    ]);
    expect(history[1]?.toolCalls).toEqual([{ name: 'findDepartments', args: {}, ok: true }]);
    const reloaded = await service.get(t.hospitalA.id, conversation.id);
    expect(reloaded.lastMessageAt.getTime()).toBe(history[1]?.createdAt.getTime());

    // A limit returns the latest messages, still oldest first.
    expect((await service.history(t.hospitalA.id, conversation.id, 1)).map((m) => m.role)).toEqual([
      'ASSISTANT',
    ]);
  });

  it('refuses empty messages and messages in a closed conversation', async () => {
    const { conversation } = await service.startWeb(t.hospitalA.id, { locale: 'en' });
    await expect(
      service.addMessage(t.hospitalA.id, conversation.id, { role: 'PATIENT', content: '   ' }),
    ).rejects.toMatchObject({ code: 'MESSAGE_EMPTY' });

    await service.closeByStaff(
      { hospitalId: t.hospitalA.id, userId: t.users.receptionA.id },
      conversation.id,
    );
    await expect(
      service.addMessage(t.hospitalA.id, conversation.id, { role: 'PATIENT', content: 'hello' }),
    ).rejects.toMatchObject({ code: 'CONVERSATION_CLOSED' });
    expect((await service.get(t.hospitalA.id, conversation.id)).closedAt).not.toBeNull();
  });

  it('links the chat to the patient who verifies in it, once', async () => {
    const amina = await patientIn(t.hospitalA.id, 'amina@patient.test');
    const other = await patientIn(t.hospitalA.id, 'other@patient.test');
    const { conversation } = await service.startWeb(t.hospitalA.id, { locale: 'en' });

    await service.attachPatient(t.hospitalA.id, conversation.id, amina.id);
    await service.attachPatient(t.hospitalA.id, conversation.id, amina.id); // repeat is harmless
    expect((await service.get(t.hospitalA.id, conversation.id)).patientId).toBe(amina.id);

    await expect(
      service.attachPatient(t.hospitalA.id, conversation.id, other.id),
    ).rejects.toMatchObject({ code: 'CONVERSATION_OWNED' });
  });

  it('keeps the first handoff reason, but an emergency always wins', async () => {
    const { conversation } = await service.startWeb(t.hospitalA.id, { locale: 'en' });
    await service.flagForHandoff(t.hospitalA.id, conversation.id, 'PATIENT_REQUEST');
    await service.flagForHandoff(t.hospitalA.id, conversation.id, 'OUT_OF_SCOPE');
    expect((await service.get(t.hospitalA.id, conversation.id)).handoffReason).toBe(
      'PATIENT_REQUEST',
    );
    await service.flagForHandoff(t.hospitalA.id, conversation.id, 'EMERGENCY');
    await service.flagForHandoff(t.hospitalA.id, conversation.id, 'LOW_CONFIDENCE');
    const flagged = await service.get(t.hospitalA.id, conversation.id);
    expect(flagged.handoffReason).toBe('EMERGENCY');
    expect(flagged.state).toBe('AI'); // the assistant keeps answering until a human takes over
  });

  describe('tenant isolation', () => {
    it("never shows or changes another hospital's conversation", async () => {
      const { conversation } = await service.startWeb(t.hospitalA.id, { locale: 'en' });
      const b = t.hospitalB.id;
      await expect(service.get(b, conversation.id)).rejects.toMatchObject({
        code: 'CONVERSATION_NOT_FOUND',
      });
      await expect(service.history(b, conversation.id)).rejects.toMatchObject({
        code: 'CONVERSATION_NOT_FOUND',
      });
      await expect(
        service.addMessage(b, conversation.id, { role: 'PATIENT', content: 'hi' }),
      ).rejects.toMatchObject({ code: 'CONVERSATION_NOT_FOUND' });
      await expect(service.flagForHandoff(b, conversation.id, 'EMERGENCY')).rejects.toMatchObject({
        code: 'CONVERSATION_NOT_FOUND',
      });
      expect(await testPrisma.message.count()).toBe(0);
    });

    it("refuses another hospital's patient, in the service and in the database", async () => {
      const foreign = await patientIn(t.hospitalB.id, 'foreign@patient.test');
      const { conversation } = await service.startWeb(t.hospitalA.id, { locale: 'en' });
      await expect(
        service.attachPatient(t.hospitalA.id, conversation.id, foreign.id),
      ).rejects.toMatchObject({ code: 'PATIENT_NOT_FOUND' });
      await expect(
        service.startWeb(t.hospitalA.id, { locale: 'en', patientId: foreign.id }),
      ).rejects.toMatchObject({ code: 'PATIENT_NOT_FOUND' });

      // Composite foreign keys: even a raw write cannot mix hospitals.
      await expect(
        testPrisma.conversation.update({
          where: { id: conversation.id },
          data: { patientId: foreign.id },
        }),
      ).rejects.toThrow();
      await expect(
        testPrisma.message.create({
          data: {
            hospitalId: t.hospitalB.id,
            conversationId: conversation.id,
            role: 'PATIENT',
            content: 'hi',
          },
        }),
      ).rejects.toThrow();
    });
  });

  it('the database refuses a blank message even when the service is bypassed', async () => {
    const { conversation } = await service.startWeb(t.hospitalA.id, { locale: 'en' });
    await expect(
      testPrisma.message.create({
        data: {
          hospitalId: t.hospitalA.id,
          conversationId: conversation.id,
          role: 'PATIENT',
          content: ' ',
        },
      }),
    ).rejects.toThrow(/messages_content_not_blank_check/);
  });
});

describe('LangGraph checkpointer', () => {
  let checkpointer: Checkpointer;

  beforeAll(async () => {
    checkpointer = await createCheckpointer(testDatabaseUrl());
    await createCheckpointer(testDatabaseUrl()).then((second) => second.close()); // setup is idempotent
  });
  afterAll(async () => {
    await checkpointer.close();
  });
  beforeEach(resetDatabase);

  const Counter = Annotation.Root({
    seen: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  });
  const graph = () =>
    new StateGraph(Counter)
      .addNode('echo', (state: typeof Counter.State) => ({
        seen: [`turn ${state.seen.length + 1}`],
      }))
      .addEdge(START, 'echo')
      .addEdge('echo', END)
      .compile({ checkpointer: checkpointer.saver });

  it('keeps each conversation thread separate across calls, in its own schema', async () => {
    const app = graph();
    const a = { configurable: { thread_id: 'conversation-a' } };
    const b = { configurable: { thread_id: 'conversation-b' } };
    await app.invoke({ seen: [] }, a);
    await app.invoke({ seen: [] }, a);
    await app.invoke({ seen: [] }, b);

    expect((await app.getState(a)).values.seen).toEqual(['turn 1', 'turn 2']);
    expect((await app.getState(b)).values.seen).toEqual(['turn 1']);

    const tables = await testPrisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'langgraph' ORDER BY tablename`;
    expect(tables.map((r) => r.tablename)).toContain('checkpoints');
  });

  it('is emptied between tests like every other table', async () => {
    const app = graph();
    const a = { configurable: { thread_id: 'conversation-a' } };
    expect((await app.getState(a)).values.seen).toBeUndefined();
  });
});
