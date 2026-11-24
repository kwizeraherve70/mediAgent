import { pino } from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';

import { WhatsAppError, type WhatsAppSender, type WhatsAppTemplate } from '@/infra/whatsapp';
import { createNotificationDelivery } from '@/modules/notifications/delivery.service';
import { createOutboxRelay } from '@/modules/notifications/relay.service';
import { createNotificationsRepo } from '@/modules/notifications/repo';
import { whatsappTemplate } from '@/modules/notifications/whatsapp-templates';
import { createWhatsAppStatusesRepo } from '@/modules/whatsapp-statuses/repo';

import { bookAs, bookingFixture, type BookingFixture } from './booking-helpers';
import { testPrisma } from './helpers';

const NUMBER_ID = '100200300';
const PHONE = '+250788100001';

class FakeTemplates implements WhatsAppSender {
  sent: WhatsAppTemplate[] = [];
  fail: WhatsAppError | null = null;
  async sendText(): Promise<never> {
    throw new Error('notifications use templates only');
  }
  async sendTemplate(message: WhatsAppTemplate) {
    if (this.fail) throw this.fail;
    this.sent.push(message);
    return { providerMessageId: `wamid.tpl-${this.sent.length}` };
  }
  async markRead() {}
}

describe('WhatsApp notifications', () => {
  let f: BookingFixture;
  let wa: FakeTemplates;
  let runDue: (finalAttempt?: boolean) => Promise<string[]>;

  beforeEach(async () => {
    f = await bookingFixture();
    wa = new FakeTemplates();
    const logger = pino({ level: 'silent' });
    const clock = f.ctx.clock.now;
    const relay = createOutboxRelay({ prisma: testPrisma, queue: f.ctx.queue, clock, logger });
    const delivery = createNotificationDelivery({
      prisma: testPrisma,
      mailer: f.ctx.mailer,
      clock,
      logger,
      webUrl: 'http://localhost:3000',
      whatsapp: wa,
    });
    runDue = async (finalAttempt = false) => {
      await relay.relayPending();
      const due = await testPrisma.notification.findMany({
        where: { status: 'QUEUED', scheduledFor: { lte: clock() } },
      });
      const outcomes: string[] = [];
      for (const n of due) outcomes.push(await delivery.deliver(n.id, { finalAttempt }));
      return outcomes;
    };
    await testPrisma.hospital.update({
      where: { id: f.hospitalId },
      data: { whatsappPhoneNumberId: NUMBER_ID },
    });
  });

  const usesWhatsApp = (data: object = {}) =>
    testPrisma.patient.update({
      where: { id: f.patient.id },
      data: { preferredChannel: 'WHATSAPP', whatsappOptInAt: new Date(), ...data },
    });
  const first = async (appointmentId: string) =>
    testPrisma.notification.findFirstOrThrow({
      where: { appointmentId, kind: 'BOOKING_CONFIRMED' },
    });

  it('sends the approved template from the hospital number to a patient who uses WhatsApp', async () => {
    await usesWhatsApp();
    const booked = await bookAs(f, f.at(3, '10:00'));
    expect(await runDue()).toEqual(['SENT']);
    expect(f.ctx.mailer.sent).toHaveLength(0);
    expect(wa.sent).toHaveLength(1);
    expect(wa.sent[0]).toMatchObject({
      from: NUMBER_ID,
      to: PHONE,
      name: 'mediagent_booking_confirmed',
      language: 'en',
    });
    expect(wa.sent[0]?.parameters[0]).toBe('Hospital A');
    expect(wa.sent[0]?.parameters[2]).toContain('10:00');
    expect(await first(booked.id)).toMatchObject({
      channel: 'WHATSAPP',
      recipient: '+2507****001',
      providerMessageId: 'wamid.tpl-1',
    });
  });

  it('uses Meta’s Kinyarwanda code', async () => {
    await usesWhatsApp({ locale: 'rw' });
    await bookAs(f, f.at(3, '10:00'));
    await runDue();
    expect(wa.sent[0]?.language).toBe('rw_RW');
  });

  it('keeps email for patients who prefer it, and when the hospital has no WhatsApp number', async () => {
    await testPrisma.patient.update({
      where: { id: f.patient.id },
      data: { whatsappOptInAt: new Date() }, // opted in, but prefers email
    });
    await bookAs(f, f.at(3, '10:00'));
    await runDue();
    expect(f.ctx.mailer.sent).toHaveLength(1);
    expect(wa.sent).toHaveLength(0);

    await usesWhatsApp();
    await testPrisma.hospital.update({
      where: { id: f.hospitalId },
      data: { whatsappPhoneNumberId: null },
    });
    await bookAs(f, f.at(4, '10:00'));
    await runDue();
    expect(f.ctx.mailer.sent).toHaveLength(2);
    expect(wa.sent).toHaveLength(0);
  });

  it('reaches a phone-only patient on WhatsApp, and never one who has not written there', async () => {
    const waOnly = await testPrisma.patient.create({
      data: {
        hospitalId: f.hospitalId,
        phoneE164: '+250788100099',
        fullName: 'Wa Only',
        whatsappOptInAt: new Date(),
      },
    });
    const silent = await testPrisma.patient.create({
      data: { hospitalId: f.hospitalId, phoneE164: '+250788100098', fullName: 'Never Wrote' },
    });
    await bookAs(f, f.at(3, '10:00'), waOnly.id);
    await bookAs(f, f.at(3, '11:00'), silent.id);
    expect((await runDue()).sort()).toEqual(['SENT', 'SKIPPED']);
    expect(wa.sent.map((m) => m.to)).toEqual(['+250788100099']);
  });

  it('retries temporary WhatsApp errors and parks refused templates as FAILED', async () => {
    await usesWhatsApp();
    const booked = await bookAs(f, f.at(3, '10:00'));
    wa.fail = new WhatsAppError('WhatsApp 400 (130429): Rate limit hit', false, 130429);
    expect(await runDue()).toEqual(['RETRY']);
    wa.fail = new WhatsAppError('WhatsApp 404 (132001): Template does not exist', true, 132001);
    expect(await runDue()).toEqual(['FAILED']);
    expect(await first(booked.id)).toMatchObject({
      status: 'FAILED',
      channel: 'WHATSAPP',
      lastError: expect.stringContaining('132001'),
    });
  });

  it('uses the hospital-cancelled template when reception cancels', async () => {
    await usesWhatsApp();
    const booked = await bookAs(f, f.at(3, '10:00'));
    await runDue();
    await f.reception.post(`${f.base}/appointments/${booked.id}/cancel`, { reason: 'Doctor away' });
    await runDue();
    expect(wa.sent.map((m) => m.name)).toEqual([
      'mediagent_booking_confirmed',
      'mediagent_booking_cancelled_by_hospital',
    ]);
  });

  it('reaches a patient reception linked by WhatsApp user id when there is no number', async () => {
    const linked = await testPrisma.patient.create({
      data: {
        hospitalId: f.hospitalId,
        fullName: 'Username User',
        whatsappUserId: 'RW.777',
        whatsappOptInAt: new Date(),
        preferredChannel: 'WHATSAPP',
      },
    });
    await bookAs(f, f.at(3, '10:00'), linked.id);
    expect(await runDue()).toEqual(['SENT']);
    expect(wa.sent[0]?.to).toBe('RW.777');
  });

  it('marks a template FAILED when Meta reports it later, or reported it first', async () => {
    await usesWhatsApp();
    const booked = await bookAs(f, f.at(3, '10:00'));
    await runDue();
    const repo = createNotificationsRepo(testPrisma);
    expect(
      await repo.failByProviderMessageId('wamid.tpl-1', 'WhatsApp 131049: Not delivered'),
    ).toBe(1);
    expect(await first(booked.id)).toMatchObject({
      status: 'FAILED',
      lastError: expect.stringContaining('131049'),
    });

    // The failure for the next template arrives before its send is recorded.
    await createWhatsAppStatusesRepo(testPrisma).saveFailed(
      'wamid.tpl-2',
      'WhatsApp 131026: Undeliverable',
      new Date(),
    );
    const second = await bookAs(f, f.at(4, '10:00'));
    expect(await runDue()).toEqual(['FAILED']);
    expect(await first(second.id)).toMatchObject({
      status: 'FAILED',
      providerMessageId: 'wamid.tpl-2',
    });
  });
});

describe('whatsappTemplate', () => {
  it('picks the variant template for a moved booking awaiting approval', () => {
    const values = { hospital: 'H', doctor: 'D', when: 'W' };
    expect(
      whatsappTemplate('BOOKING_RESCHEDULED', 'fr', values, { awaitingApproval: true }),
    ).toEqual({
      name: 'mediagent_booking_rescheduled_pending',
      language: 'fr',
      parameters: ['H', 'D', 'W'],
    });
    expect(whatsappTemplate('BOOKING_RESCHEDULED', 'en', values).name).toBe(
      'mediagent_booking_rescheduled',
    );
    expect(whatsappTemplate('BOOKING_CANCELLED', 'en', values).name).toBe(
      'mediagent_booking_cancelled',
    );
  });
});
