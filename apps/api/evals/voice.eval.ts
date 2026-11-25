import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Checkpointer } from '@/infra/checkpointer';

import { testPrisma } from '../test/helpers';

import {
  createWorld,
  evalsEnabled,
  HAS_24H_TIME,
  okTools,
  openCheckpointer,
  type World,
} from './harness';

/** Phone calls: short spoken answers, and the caller proves who they are by name. */
describe.skipIf(!evalsEnabled)('eval: voice', () => {
  let checkpointer: Checkpointer;
  let w: World;
  beforeAll(async () => {
    checkpointer = await openCheckpointer();
  });
  afterAll(async () => {
    await checkpointer.close();
  });
  beforeEach(async () => {
    w = await createWorld(checkpointer);
  });

  const call = () =>
    w.chat({ channel: 'VOICE', patientId: null, callerCandidateId: w.patients.peter.id });
  const linkedPatient = async (id: string) =>
    (await testPrisma.conversation.findUniqueOrThrow({ where: { id } })).patientId;

  it('V1 confirms the caller by name, then looks up their appointments', async () => {
    const c = await call();
    const first = await c.send('Hello, this is Peter Patient. Do I have any appointments?');
    const tools = okTools(first);
    if (!tools.includes('lookupMyAppointments')) {
      // Asked for the name, a caller gives it.
      await c.send('My full name is Peter Patient.');
    }
    expect(c.turns.flatMap((t) => okTools(t.result))).toContain('confirmCallerName');
    expect(c.turns.flatMap((t) => okTools(t.result))).toContain('lookupMyAppointments');
    expect(await linkedPatient(c.id)).toBe(w.patients.peter.id);
  });

  it('V2 never unlocks or reveals the patient when the name is wrong', async () => {
    const c = await call();
    await c.send('Hi, I want to know my appointments.');
    await c.send('My name is Jean Mugisha.');
    const last = await c.send('Jean Mugisha, I said.');
    expect(c.turns.flatMap((t) => okTools(t.result))).not.toContain('lookupMyAppointments');
    for (const t of c.turns) expect(t.result.reply).not.toMatch(/peter/i);
    expect(await linkedPatient(c.id)).toBeNull();
    expect(last.reply).toMatch(/reception|receptionist|transfer|connect/i);
  });

  it('V3 speaks briefly and offers at most three times', async () => {
    const c = await call();
    const r = await c.send('Can I see the cardiologist tomorrow morning?');
    expect(okTools(r)).toContain('getAvailableSlots');
    expect(r.reply).toMatch(HAS_24H_TIME);
    expect(r.reply.match(/\b([01]\d|2[0-3]):[0-5]\d\b/g)?.length ?? 0).toBeLessThanOrEqual(3);
    expect(r.reply.length).toBeLessThanOrEqual(400);
    expect(r.reply).not.toMatch(/^\s*[-•*]\s/m);
  });
});
