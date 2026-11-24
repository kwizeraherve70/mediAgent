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

/** WhatsApp: no cards or sign-in box, and the number is the identity. */
describe.skipIf(!evalsEnabled)('eval: whatsapp', () => {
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

  it('W1 writes the free times in the message itself', async () => {
    const c = await w.chat({ channel: 'WHATSAPP' });
    const r = await c.send('Can I see the cardiologist tomorrow morning?');
    expect(okTools(r)).toContain('getAvailableSlots');
    expect(r.reply).toMatch(HAS_24H_TIME);
    expect(await testPrisma.appointment.count()).toBe(0);
  });

  it('W2 with a shared number, says reception will confirm who it is — never asks for an email code', async () => {
    const c = await w.chat({ channel: 'WHATSAPP', patientId: null });
    const r = await c.send('Please show me my appointments.');
    expect(r.ui.needsVerification).toBe(true);
    expect(r.reply).toMatch(/reception|receptionist/i);
    expect(r.reply).not.toMatch(/\bcode\b|e-?mail/i);
    expect(okTools(r)).not.toContain('requestHuman');
  });
});
