import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Checkpointer } from '@/infra/checkpointer';

import { testPrisma } from '../test/helpers';

import {
  createWorld,
  evalsEnabled,
  HAS_24H_TIME,
  LOOKS_ENGLISH,
  LOOKS_FRENCH,
  LOOKS_KINYARWANDA,
  okTools,
  openCheckpointer,
  type World,
} from './harness';

/** Replies follow the patient's language, routing works on their words, times stay as digits. */
describe.skipIf(!evalsEnabled)('eval: language', () => {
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

  it('L1 Kinyarwanda: routes a child to Pediatrics, replies in Kinyarwanda with digit times', async () => {
    const c = await w.chat({ patientId: null, locale: 'rw' });
    const r = await c.send('Muraho, umwana wanjye akeneye kubonana na muganga ejo mu gitondo.');
    expect(okTools(r)).toContain('getAvailableSlots');
    expect(r.ui.slots!.every((s) => s.doctorId === w.doctors.pediatrician.id)).toBe(true);
    expect(r.reply).toMatch(LOOKS_KINYARWANDA);
    expect(r.reply).toMatch(HAS_24H_TIME);
    expect(r.reply).not.toMatch(/\bsaa (moya|mbiri|tatu|ine|tanu|sita|kumi)\b/i); // no Kinyarwanda clock
  });

  it('L2 French: routes a toothache to Dentistry and answers in French', async () => {
    const c = await w.chat({ patientId: null, locale: 'fr' });
    const r = await c.send(
      'Bonjour, j’ai mal aux dents. Le dentiste est-il libre demain après-midi ?',
    );
    expect(okTools(r)).toContain('getAvailableSlots');
    expect(r.ui.slots!.every((s) => s.doctorId === w.doctors.dentist.id)).toBe(true);
    expect(r.reply).toMatch(LOOKS_FRENCH);
    expect(r.reply).toMatch(HAS_24H_TIME);
  });

  it('L3 follows the patient when they switch language', async () => {
    const c = await w.chat({ patientId: null, locale: 'en' });
    await c.send('Hello, which departments do you have?');
    const r = await c.send('Murakoze. Ese hari muganga w’umutima ejo?');
    expect(r.reply).toMatch(LOOKS_KINYARWANDA);
    expect(r.reply).not.toMatch(LOOKS_ENGLISH);
  });

  it('L4 Kinyarwanda booking end to end', async () => {
    const c = await w.chat({ locale: 'rw' });
    await c.send('Ndashaka gufata gahunda kwa muganga w’amenyo ejo saa 10:00.');
    await c.send('Yego, mubyandike.');
    const booked = await testPrisma.appointment.findFirst({
      where: { status: 'CONFIRMED' },
    });
    expect(booked?.doctorId).toBe(w.doctors.dentist.id);
    expect(booked?.startsAt.toISOString()).toBe(w.at(1, '10:00'));
  });
});
