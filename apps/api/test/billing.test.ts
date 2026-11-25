import { createHmac } from 'node:crypto';

import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Agent } from '@/agent/graph';
import {
  createFakePaymentGateway,
  verifyPaypackSignature,
  type FakePaymentGateway,
} from '@/infra/payments';
import { createAuditRepo } from '@/modules/audit/repo';
import { createAuditLogger } from '@/modules/audit/service';
import { addMonths, subscriptionTimes } from '@/modules/billing/access';
import { createBillingService } from '@/modules/billing/service';

import { bookingFixture, type BookingFixture } from './booking-helpers';
import {
  asUser,
  createTestApp,
  FakeMailer,
  loginPatient,
  loginStaff,
  resetDatabase,
  testPrisma,
} from './helpers';

const DAY = 86_400_000;
const WEBHOOK_SECRET = 'paypack-webhook-secret';
const sign = (body: string) => createHmac('sha256', WEBHOOK_SECRET).update(body).digest('base64');

describe('subscription state (computed from dates)', () => {
  const now = new Date('2026-12-15T10:00:00Z');
  const base = {
    plan: 'STANDARD' as const,
    billingExempt: false,
    trialEndsAt: null,
    paidUntil: null,
  };

  it('moves trial → grace → paused, and paid periods show ACTIVE', () => {
    const at = (offsetDays: number) => new Date(now.getTime() + offsetDays * DAY);
    expect(subscriptionTimes({ ...base, trialEndsAt: at(3) }, now).state).toBe('TRIAL');
    expect(subscriptionTimes({ ...base, trialEndsAt: at(-3) }, now).state).toBe('GRACE');
    expect(subscriptionTimes({ ...base, trialEndsAt: at(-8) }, now).state).toBe('PAUSED');
    expect(subscriptionTimes({ ...base, trialEndsAt: at(-40), paidUntil: at(10) }, now).state).toBe(
      'ACTIVE',
    );
    expect(subscriptionTimes({ ...base }, now).state).toBe('PAUSED');
    expect(subscriptionTimes({ ...base, billingExempt: true }, now).state).toBe('EXEMPT');
    const grace = subscriptionTimes({ ...base, paidUntil: at(-1) }, now);
    expect(grace.pausesAt).toEqual(at(6));
  });

  it('adds calendar months, keeping the day where it exists', () => {
    expect(addMonths(new Date('2026-01-31T08:00:00Z'), 1).toISOString()).toBe(
      '2026-02-28T08:00:00.000Z',
    );
    expect(addMonths(new Date('2026-11-26T08:00:00Z'), 3).toISOString()).toBe(
      '2027-02-26T08:00:00.000Z',
    );
  });

  it('verifies Paypack signatures over the raw body', () => {
    const body = Buffer.from('{"kind":"transaction:processed"}');
    expect(verifyPaypackSignature(body, sign(body.toString()), WEBHOOK_SECRET)).toBe(true);
    expect(verifyPaypackSignature(body, sign('{}'), WEBHOOK_SECRET)).toBe(false);
    expect(verifyPaypackSignature(body, undefined, WEBHOOK_SECRET)).toBe(false);
    expect(verifyPaypackSignature(body, 'not base64!!', WEBHOOK_SECRET)).toBe(false);
  });
});

describe('self-serve sign-up and the setup wizard', () => {
  let ctx: ReturnType<typeof createTestApp>;
  const signup = {
    hospitalName: 'Kigali Family Clinic',
    slug: 'kigali-family',
    fullName: 'Alice Admin',
    email: 'Alice@Clinic.test',
    password: 'CorrectHorse42!',
    locale: 'en',
    acceptTerms: true,
  };

  beforeEach(async () => {
    await resetDatabase();
    ctx = createTestApp();
  });

  it('creates an unpublished hospital on a trial and signs its admin in', async () => {
    const res = await request(ctx.app).post('/api/v1/auth/signup').send(signup).expect(201);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.headers['set-cookie']?.[0]).toContain('ma_rt=');

    const hospital = await testPrisma.hospital.findUniqueOrThrow({
      where: { slug: 'kigali-family' },
    });
    expect(res.body.hospitalId).toBe(hospital.id);
    expect(hospital).toMatchObject({ plan: 'STANDARD', billingExempt: false, publishedAt: null });
    const trialDays = (hospital.trialEndsAt!.getTime() - Date.now()) / DAY;
    expect(trialDays).toBeGreaterThan(29.9);
    expect(trialDays).toBeLessThan(30.1);
    const user = await testPrisma.user.findUniqueOrThrow({
      where: { email: 'alice@clinic.test' },
      include: { memberships: true },
    });
    expect(user.memberships).toMatchObject([{ hospitalId: hospital.id, role: 'HOSPITAL_ADMIN' }]);
    expect(ctx.mailer.sent.at(-1)?.text).toContain('/en/verify-email?token=');

    // Patients can't find it yet.
    await request(ctx.app).get('/api/v1/public/hospitals/kigali-family').expect(404);
    await request(ctx.app)
      .post('/api/v1/auth/patient/otp')
      .send({ hospitalSlug: 'kigali-family', email: 'p@x.test' })
      .expect((r) => expect(r.status).not.toBe(202));
  });

  it('refuses a taken email, a taken or reserved address, and no terms', async () => {
    await request(ctx.app).post('/api/v1/auth/signup').send(signup).expect(201);
    const again = await request(ctx.app)
      .post('/api/v1/auth/signup')
      .send({ ...signup, slug: 'another' })
      .expect(409);
    expect(again.body.error.code).toBe('EMAIL_TAKEN');
    const slug = await request(ctx.app)
      .post('/api/v1/auth/signup')
      .send({ ...signup, email: 'bob@clinic.test' })
      .expect(409);
    expect(slug.body.error.code).toBe('SLUG_TAKEN');
    await request(ctx.app)
      .post('/api/v1/auth/signup')
      .send({ ...signup, email: 'c@clinic.test', slug: 'platform' })
      .expect(400);
    await request(ctx.app)
      .post('/api/v1/auth/signup')
      .send({ ...signup, email: 'd@clinic.test', slug: 'd-clinic', acceptTerms: false })
      .expect(400);
  });

  it('goes live only once every setup step is done', async () => {
    const res = await request(ctx.app).post('/api/v1/auth/signup').send(signup).expect(201);
    const admin = asUser(ctx.app, res.body.accessToken);
    const base = `/api/v1/hospitals/${res.body.hospitalId}`;

    const start = await admin.get(`${base}/onboarding`).expect(200);
    expect(start.body).toEqual({
      published: false,
      steps: {
        emailVerified: false,
        profile: false,
        hours: false,
        departments: false,
        doctors: false,
        schedules: false,
      },
    });
    const notReady = await admin.post(`${base}/go-live`).expect(409);
    expect(notReady.body.error).toMatchObject({ code: 'NOT_READY' });
    expect(notReady.body.error.details.missing).toHaveLength(6);

    await request(ctx.app)
      .post('/api/v1/auth/email/verify')
      .send({ token: ctx.mailer.lastToken() })
      .expect(204);
    await admin.patch(base, { address: 'KN 3 Ave, Kigali', phone: '+250788000111' }).expect(200);
    await admin
      .put(`${base}/operating-hours`, {
        days: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, openMinute: 480, closeMinute: 1020 })),
      })
      .expect(200);
    const department = await admin.post(`${base}/departments`, { name: 'General' }).expect(201);
    const doctor = await admin
      .post(`${base}/doctors`, {
        email: 'dr.ines@clinic.test',
        fullName: 'Ines Doctor',
        title: 'General practitioner',
        departmentId: department.body.id,
      })
      .expect(201);
    await testPrisma.workingHours.create({
      data: {
        hospitalId: res.body.hospitalId,
        doctorId: doctor.body.id,
        weekday: 1,
        startMinute: 480,
        endMinute: 720,
      },
    });

    const live = await admin.post(`${base}/go-live`).expect(200);
    expect(live.body.published).toBe(true);
    await request(ctx.app).get('/api/v1/public/hospitals/kigali-family').expect(200);
  });
});

describe('mobile-money payments (Paypack)', () => {
  let f: BookingFixture;
  let gateway: FakePaymentGateway;
  let ctx: ReturnType<typeof createTestApp>;
  let admin: ReturnType<typeof asUser>;
  let path: string;
  let trialEndsAt: Date;

  beforeEach(async () => {
    f = await bookingFixture();
    gateway = createFakePaymentGateway({ settleAfterMs: null });
    ctx = createTestApp({ payments: { gateway, webhookSecret: WEBHOOK_SECRET } });
    admin = asUser(ctx.app, (await loginStaff(ctx.app, 'admin@a.test')).accessToken);
    path = `/api/v1/hospitals/${f.hospitalId}/billing`;
    trialEndsAt = new Date(Date.now() + 10 * DAY);
    await testPrisma.hospital.update({
      where: { id: f.hospitalId },
      data: { billingExempt: false, plan: 'STANDARD', trialEndsAt },
    });
  });

  const webhook = (body: object, signature?: string) => {
    const raw = JSON.stringify(body);
    return request(ctx.app)
      .post('/api/v1/webhooks/paypack')
      .set('Content-Type', 'application/json')
      .set('X-Paypack-Signature', signature ?? sign(raw))
      .send(raw);
  };

  it('requests the payment, then applies it once when the provider confirms', async () => {
    const overview = await admin.get(path).expect(200);
    expect(overview.body.subscription).toMatchObject({
      plan: 'STANDARD',
      state: 'TRIAL',
      usage: { doctors: 1, conversationsThisMonth: 0 },
    });

    const started = await admin
      .post(`${path}/payments`, { plan: 'PRO', months: 3, phone: '+250 788 123 456' })
      .expect(201);
    expect(started.body).toMatchObject({
      status: 'PENDING',
      amountRwf: 750_000,
      phone: '078•••3456',
      method: 'PAYPACK',
    });
    expect(gateway.requests).toEqual([
      { amount: 750_000, phone: '0788123456', idempotencyKey: started.body.id.replace(/-/g, '') },
    ]);
    // One request waiting on a phone at a time.
    const second = await admin
      .post(`${path}/payments`, { plan: 'PRO', months: 1, phone: '0788123456' })
      .expect(409);
    expect(second.body.error.code).toBe('PAYMENT_PENDING');

    // Still pending while the payer has not approved.
    await admin.get(`${path}/payments/${started.body.id}`).expect(200, /"PENDING"/);

    const ref = (await testPrisma.payment.findUniqueOrThrow({ where: { id: started.body.id } }))
      .providerRef!;
    gateway.settle(ref, 'successful');
    const event = {
      event_id: 'evt-1',
      kind: 'transaction:processed',
      data: {
        ref,
        kind: 'CASHIN',
        status: 'successful',
        provider: 'mtn',
        fee: 2.3,
        amount: 750_000,
      },
    };
    await webhook(event).expect(200);
    await webhook(event).expect(200); // Paypack retries: applied once

    const done = await admin.get(`${path}/payments/${started.body.id}`).expect(200);
    expect(done.body).toMatchObject({ status: 'SUCCEEDED', network: 'mtn' });
    // Paying during the trial starts after it: nothing is lost.
    expect(done.body.periodStart).toBe(trialEndsAt.toISOString());
    expect(done.body.periodEnd).toBe(addMonths(trialEndsAt, 3).toISOString());
    const hospital = await testPrisma.hospital.findUniqueOrThrow({ where: { id: f.hospitalId } });
    expect(hospital).toMatchObject({ plan: 'PRO', paidUntil: addMonths(trialEndsAt, 3) });
    expect((await admin.get(path)).body.subscription.state).toBe('ACTIVE');
    expect(ctx.mailer.sent.filter((m) => m.subject.includes('payment received'))).toHaveLength(1);
    expect(
      await testPrisma.auditLog.count({ where: { action: 'billing.payment_succeeded' } }),
    ).toBe(1);
  });

  it('settles by polling when no webhook comes, and records a declined payment', async () => {
    const started = await admin
      .post(`${path}/payments`, { plan: 'STANDARD', months: 1, phone: '0722000000' })
      .expect(201);
    const ref = (await testPrisma.payment.findUniqueOrThrow({ where: { id: started.body.id } }))
      .providerRef!;
    gateway.settle(ref, 'failed');
    const failed = await admin.get(`${path}/payments/${started.body.id}`).expect(200);
    expect(failed.body).toMatchObject({ status: 'FAILED', failureReason: 'declined' });
    expect(
      (await testPrisma.hospital.findUniqueOrThrow({ where: { id: f.hospitalId } })).paidUntil,
    ).toBeNull();
    // The next attempt is allowed.
    await admin
      .post(`${path}/payments`, { plan: 'STANDARD', months: 1, phone: '0722000001' })
      .expect(201);
  });

  it('rejects unsigned webhooks and answers Paypack’s HEAD check', async () => {
    await request(ctx.app).head('/api/v1/webhooks/paypack').expect(200);
    const res = await webhook({ kind: 'transaction:processed', data: { ref: 'x' } }, sign('other'));
    expect(res.status).toBe(401);
    const off = createTestApp();
    await request(off.app).head('/api/v1/webhooks/paypack').expect(404);
  });

  it('checks who pays, the number, exemption, and that the plan fits', async () => {
    await f.reception
      .post(`${path}/payments`, { plan: 'PRO', months: 1, phone: '0788123456' })
      .expect(403);
    await admin
      .post(`${path}/payments`, { plan: 'PRO', months: 1, phone: '0711111111' })
      .expect(400);
    await admin
      .post(`${path}/payments`, { plan: 'PRO', months: 2, phone: '0788123456' })
      .expect(400);
    // Reception sees the state (for the banner), not the payments.
    const seen = await f.reception.get(path).expect(200);
    expect(seen.body.payments).toBeNull();

    for (let i = 0; i < 5; i += 1) {
      const user = await testPrisma.user.create({
        data: {
          email: `dr${i}@a.test`,
          fullName: `Doctor ${i}`,
          memberships: { create: { hospitalId: f.hospitalId, role: 'DOCTOR' } },
        },
      });
      await testPrisma.doctor.create({
        data: { hospitalId: f.hospitalId, userId: user.id, title: 'GP' },
      });
    }
    const small = await admin
      .post(`${path}/payments`, { plan: 'STARTER', months: 1, phone: '0788123456' })
      .expect(409);
    expect(small.body.error).toMatchObject({
      code: 'PLAN_TOO_SMALL',
      details: { doctors: 6, maxDoctors: 5 },
    });

    await testPrisma.hospital.update({
      where: { id: f.hospitalId },
      data: { billingExempt: true },
    });
    const exempt = await admin
      .post(`${path}/payments`, { plan: 'PRO', months: 1, phone: '0788123456' })
      .expect(409);
    expect(exempt.body.error.code).toBe('BILLING_EXEMPT');
  });

  it('the sweep asks about pending payments and expires abandoned ones', async () => {
    const mailer = new FakeMailer();
    const logger = pino({ level: 'silent' });
    let now = new Date();
    const billing = createBillingService({
      prisma: testPrisma,
      gateway,
      audit: createAuditLogger(createAuditRepo(testPrisma), logger),
      mailer,
      clock: () => now,
      logger,
      webUrl: 'http://localhost:3000',
    });
    const a = await admin
      .post(`${path}/payments`, { plan: 'STANDARD', months: 1, phone: '0788123456' })
      .expect(201);
    now = new Date(Date.now() + 31 * 60_000);
    expect(await billing.sweepPayments()).toEqual({ checked: 1, expired: 1 });
    expect((await testPrisma.payment.findUniqueOrThrow({ where: { id: a.body.id } })).status).toBe(
      'EXPIRED',
    );

    // A late success still applies: the money was taken.
    const ref = (await testPrisma.payment.findUniqueOrThrow({ where: { id: a.body.id } }))
      .providerRef!;
    await billing.providerEvent({ ref, status: 'successful' });
    expect((await testPrisma.payment.findUniqueOrThrow({ where: { id: a.body.id } })).status).toBe(
      'SUCCEEDED',
    );
  });
});

describe('what a lapsed subscription and the plan limits switch off', () => {
  let f: BookingFixture;
  const stubAgent = {
    runTurn: async () => {
      throw new Error('not used');
    },
  } as unknown as Agent;

  beforeEach(async () => {
    f = await bookingFixture();
  });

  const lapse = (days: number) =>
    testPrisma.hospital.update({
      where: { id: f.hospitalId },
      data: {
        billingExempt: false,
        plan: 'STANDARD',
        trialEndsAt: new Date(Date.now() - days * DAY),
      },
    });

  it('pauses the assistant and online booking after the grace period, not staff', async () => {
    const ctx = createTestApp({ agent: stubAgent });
    const chat = () =>
      request(ctx.app)
        .post('/api/v1/public/hospitals/hospital-a/chat/conversations')
        .send({ locale: 'en' });

    await lapse(3); // grace: everything still works
    await chat().expect(201);

    await lapse(8);
    const paused = await chat().expect(403);
    expect(paused.body.error.code).toBe('ASSISTANT_PAUSED');

    const patient = await loginPatient(ctx, 'hospital-a', 'peter@patient.test');
    const hold = await asUser(ctx.app, patient.accessToken)
      .post(`${f.base}/appointments/holds`, {
        doctorId: f.doctor.id,
        startsAt: f.at(2, '10:00'),
        channel: 'WEB_FORM',
      })
      .expect(403);
    expect(hold.body.error.code).toBe('BOOKING_PAUSED');

    // Reception keeps booking; the public page stays up (it tells patients to call).
    await f.reception
      .post(`${f.base}/appointments/holds`, {
        doctorId: f.doctor.id,
        startsAt: f.at(2, '10:00'),
        patientId: f.patient.id,
        channel: 'RECEPTION',
      })
      .expect(201);
    await request(ctx.app).get('/api/v1/public/hospitals/hospital-a').expect(200);
  });

  it('enforces the doctor limit, the plan’s channels and the monthly conversations', async () => {
    await testPrisma.hospital.update({ where: { id: f.hospitalId }, data: { plan: 'STARTER' } });
    const blocked = await f.admin
      .patch(f.base, { whatsappPhoneNumberId: '1234567890' })
      .expect(403);
    expect(blocked.body.error.code).toBe('PLAN_FEATURE');

    for (let i = 0; i < 4; i += 1) {
      await f.admin
        .post(`${f.base}/doctors`, { email: `d${i}@a.test`, fullName: `Doctor ${i}`, title: 'GP' })
        .expect(201);
    }
    const full = await f.admin
      .post(`${f.base}/doctors`, { email: 'd9@a.test', fullName: 'Doctor 9', title: 'GP' })
      .expect(409);
    expect(full.body.error.code).toBe('PLAN_LIMIT_DOCTORS');

    const logger = pino({ level: 'silent' });
    const billing = createBillingService({
      prisma: testPrisma,
      gateway: createFakePaymentGateway({ settleAfterMs: null }),
      audit: createAuditLogger(createAuditRepo(testPrisma), logger),
      mailer: new FakeMailer(),
      clock: () => new Date(),
      logger,
      webUrl: 'http://localhost:3000',
    });
    expect(await billing.access.check(f.hospitalId, 'WHATSAPP')).toEqual({
      allowed: false,
      reason: 'CHANNEL_NOT_IN_PLAN',
    });
    // Starter: 500 conversations a month. The 500th still gets the assistant, the 501st not.
    const createdAt = new Date();
    await testPrisma.conversation.createMany({
      data: Array.from({ length: 500 }, (_, i) => ({
        hospitalId: f.hospitalId,
        channel: 'WEB' as const,
        createdAt: new Date(createdAt.getTime() - (500 - i) * 1000),
      })),
    });
    const conversations = await testPrisma.conversation.findMany({ orderBy: { createdAt: 'asc' } });
    expect(await billing.access.check(f.hospitalId, 'WEB', conversations[499])).toEqual({
      allowed: true,
    });
    expect(await billing.access.check(f.hospitalId, 'WEB')).toEqual({
      allowed: false,
      reason: 'MONTHLY_LIMIT',
    });
  });

  it('emails admins before the end, in grace, and when paused — once each', async () => {
    const mailer = new FakeMailer();
    const logger = pino({ level: 'silent' });
    let now = new Date();
    const billing = createBillingService({
      prisma: testPrisma,
      gateway: createFakePaymentGateway({ settleAfterMs: null }),
      audit: createAuditLogger(createAuditRepo(testPrisma), logger),
      mailer,
      clock: () => now,
      logger,
      webUrl: 'http://localhost:3000',
    });
    const end = new Date(Date.now() + 5 * DAY);
    await testPrisma.hospital.update({
      where: { id: f.hospitalId },
      data: { billingExempt: false, trialEndsAt: end },
    });
    expect(await billing.sendNotices()).toEqual({ sent: 1 });
    expect(await billing.sendNotices()).toEqual({ sent: 0 });
    expect(mailer.sent.at(-1)).toMatchObject({ to: 'admin@a.test' });
    expect(mailer.sent.at(-1)?.text).toContain('/en/dashboard/admin/billing');
    now = new Date(end.getTime() + DAY);
    expect(await billing.sendNotices()).toEqual({ sent: 1 });
    now = new Date(end.getTime() + 8 * DAY);
    expect(await billing.sendNotices()).toEqual({ sent: 1 });
    expect(mailer.sent.map((m) => m.subject)).toEqual([
      'Hospital A: your MediAgent subscription ends soon',
      'Hospital A: your MediAgent subscription has ended',
      'Hospital A: the booking assistant is paused',
    ]);
  });
});

describe('platform console (super admin)', () => {
  let f: BookingFixture;
  let superAdmin: ReturnType<typeof asUser>;

  beforeEach(async () => {
    f = await bookingFixture();
    superAdmin = asUser(
      f.ctx.app,
      (await loginStaff(f.ctx.app, 'super@platform.test')).accessToken,
    );
  });

  it('lists every hospital with its subscription, for super admins only', async () => {
    await f.admin.get('/api/v1/platform/hospitals').expect(403);
    await request(f.ctx.app).get('/api/v1/platform/hospitals').expect(401);
    const res = await superAdmin.get('/api/v1/platform/hospitals').expect(200);
    expect(res.body.hospitals).toHaveLength(2);
    expect(res.body.hospitals.find((h: { slug: string }) => h.slug === 'hospital-a')).toMatchObject(
      {
        published: true,
        isActive: true,
        subscription: { state: 'EXEMPT', plan: 'PRO', usage: { doctors: 1 } },
        admins: [{ email: 'admin@a.test' }],
      },
    );
    expect(res.body.totals).toMatchObject({ byState: { EXEMPT: 2 }, monthlyRecurringRwf: 0 });
  });

  it('records a bank transfer, changes the plan, and suspends a hospital', async () => {
    const path = `/api/v1/platform/hospitals/${f.hospitalId}`;
    await superAdmin
      .patch(path, { billingExempt: false, plan: 'STANDARD', trialEndsAt: null })
      .expect(200);
    expect((await superAdmin.get(path)).body.hospital.subscription.state).toBe('PAUSED');

    const paid = await superAdmin
      .post(`${path}/payments`, {
        plan: 'STANDARD',
        months: 12,
        amountRwf: 1_080_000,
        note: 'Bank transfer BK-123',
      })
      .expect(201);
    expect(paid.body.hospital.subscription.state).toBe('ACTIVE');
    expect(paid.body.payments[0]).toMatchObject({
      method: 'MANUAL',
      status: 'SUCCEEDED',
      months: 12,
    });
    const overview = (await superAdmin.get('/api/v1/platform/hospitals')).body;
    expect(overview.totals).toMatchObject({
      monthlyRecurringRwf: 90_000,
      collectedLast30DaysRwf: 1_080_000,
    });

    await superAdmin.patch(path, { isActive: false }).expect(200);
    await request(f.ctx.app).get('/api/v1/public/hospitals/hospital-a').expect(404);
    await f.admin.get(f.base).expect(403);
    expect(
      await testPrisma.auditLog.count({ where: { action: 'platform.hospital_suspended' } }),
    ).toBe(1);
    await superAdmin.patch(path, {}).expect(400);
  });
});
