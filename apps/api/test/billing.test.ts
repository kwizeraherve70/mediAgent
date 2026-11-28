import { pino } from 'pino';
import { Webhook } from 'standardwebhooks';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Agent } from '@/agent/graph';
import {
  createFakePaymentGateway,
  toMajorUnits,
  verifyDodoWebhook,
  WebhookSignatureError,
  type FakePaymentGateway,
  type ProviderPayment,
  type ProviderSubscription,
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
/** Dodo signing secrets are `whsec_` + base64 (Standard Webhooks). */
const WEBHOOK_SECRET = `whsec_${Buffer.from('dodo-test-webhook-signing-secret!').toString('base64')}`;
const signer = new Webhook(WEBHOOK_SECRET);

/** A Dodo webhook delivery: the JSON body and its Standard Webhooks headers. */
function signedDelivery(
  type: string,
  data: object,
  opts: { id?: string; timestamp?: Date; secret?: string } = {},
) {
  const id = opts.id ?? `msg_${Math.random().toString(36).slice(2)}`;
  const body = JSON.stringify({
    business_id: 'bus_test',
    type,
    timestamp: (opts.timestamp ?? new Date()).toISOString(),
    data,
  });
  const sentAt = new Date();
  const signature = (opts.secret ? new Webhook(opts.secret) : signer).sign(id, sentAt, body);
  return {
    body,
    headers: {
      'webhook-id': id,
      'webhook-timestamp': String(Math.floor(sentAt.getTime() / 1000)),
      'webhook-signature': signature,
    },
  };
}

/** Dodo's Subscription object (the fields we read, plus a few we ignore). */
const subscriptionData = (s: ProviderSubscription, over: object = {}) => ({
  payload_type: 'Subscription',
  subscription_id: s.id,
  status: s.status,
  product_id: s.productId,
  quantity: 1,
  customer: { customer_id: s.customerId, email: 'admin@a.test', name: 'Hospital A' },
  next_billing_date: s.nextBillingAt.toISOString(),
  previous_billing_date: new Date().toISOString(),
  cancel_at_next_billing_date: s.cancelAtPeriodEnd,
  metadata: s.metadata,
  currency: 'USD',
  recurring_pre_tax_amount: 8_000,
  ...over,
});

/** Dodo's Payment object. */
const paymentData = (p: ProviderPayment, over: object = {}) => ({
  payload_type: 'Payment',
  payment_id: p.id,
  status: 'succeeded',
  subscription_id: p.subscriptionId,
  subscription_ids: p.subscriptionId ? [p.subscriptionId] : [],
  customer: { customer_id: p.customerId, email: 'admin@a.test', name: 'Hospital A' },
  metadata: p.metadata,
  total_amount: p.totalAmount,
  currency: p.currency,
  settlement_amount: p.settlementAmount ?? p.totalAmount,
  settlement_currency: p.settlementCurrency ?? 'USD',
  card_network: p.cardNetwork,
  card_last_four: p.cardLast4,
  charge_type: 'renewal',
  service_periods: p.servicePeriod
    ? [
        {
          subscription_id: p.subscriptionId,
          starts_at: p.servicePeriod.startsAt.toISOString(),
          ends_at: p.servicePeriod.endsAt.toISOString(),
          proration_factor: '1',
        },
      ]
    : [],
  ...over,
});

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

  it('verifies Dodo webhooks (Standard Webhooks) over the raw body', () => {
    const d = signedDelivery('dispute.opened', { dispute_id: 'dsp_1' });
    const headers = {
      id: d.headers['webhook-id'],
      signature: d.headers['webhook-signature'],
      timestamp: d.headers['webhook-timestamp'],
    };
    expect(verifyDodoWebhook(d.body, headers, WEBHOOK_SECRET)).toMatchObject({
      id: headers.id,
      type: 'dispute.opened',
      kind: 'other',
    });
    // One changed byte, another secret, a missing header, or a replay from long ago: refused.
    const refused = [
      () => verifyDodoWebhook(d.body.replace('dsp_1', 'dsp_2'), headers, WEBHOOK_SECRET),
      () => verifyDodoWebhook(d.body, headers, `whsec_${Buffer.from('other').toString('base64')}`),
      () => verifyDodoWebhook(d.body, { ...headers, signature: undefined }, WEBHOOK_SECRET),
      () => verifyDodoWebhook(d.body, { ...headers, timestamp: '1700000000' }, WEBHOOK_SECRET),
    ];
    for (const attempt of refused) expect(attempt).toThrow(WebhookSignatureError);
  });

  it('reads Dodo amounts in the currency’s smallest unit', () => {
    expect(toMajorUnits(8_000, 'USD')).toBe(80);
    expect(toMajorUnits(250_000, 'RWF')).toBe(250_000); // no minor unit
    expect(toMajorUnits(1999, 'usd')).toBe(19.99);
    expect(toMajorUnits(1500, 'KWD')).toBe(1.5);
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

describe('card subscriptions (Dodo Payments)', () => {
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

  const webhook = (
    type: string,
    data: object,
    opts?: Parameters<typeof signedDelivery>[2],
    app = ctx.app,
  ) => {
    const d = signedDelivery(type, data, opts);
    return request(app)
      .post('/api/v1/webhooks/dodo')
      .set('Content-Type', 'application/json')
      .set(d.headers)
      .send(d.body);
  };
  const hospital = () => testPrisma.hospital.findUniqueOrThrow({ where: { id: f.hospitalId } });

  /** Checkout → the payer completes it on Dodo → `subscription.active` arrives. */
  async function subscribe(plan: 'STARTER' | 'STANDARD' | 'PRO' = 'PRO') {
    await admin.post(`${path}/checkout`, { plan }).expect(201);
    const { subscription, payment } = await gateway.complete(gateway.checkouts.at(-1)!.sessionId);
    await webhook('subscription.active', subscriptionData(subscription)).expect(200);
    return { subscription, payment };
  }

  it('starts a hosted card checkout that carries the rest of the trial over', async () => {
    const before = await admin.get(path).expect(200);
    expect(before.body.subscription).toMatchObject({ state: 'TRIAL', card: null });

    const res = await admin.post(`${path}/checkout`, { plan: 'PRO' }).expect(201);
    const url = new URL(res.body.checkoutUrl);
    expect(url.pathname).toBe('/en/dashboard/admin/billing');
    expect(url.searchParams.get('checkout')).toBe('done');

    expect(gateway.customers).toMatchObject([
      { email: 'admin@a.test', name: 'Hospital A', hospitalId: f.hospitalId },
    ]);
    // 10 days of trial left: Dodo charges the card when they end, not now.
    expect(gateway.checkouts).toMatchObject([{ plan: 'PRO', trialDays: 10 }]);
    expect((await hospital()).dodoCustomerId).toBe(gateway.customers[0]!.id);

    // Abandoned and started again: the same Dodo customer.
    await admin.post(`${path}/checkout`, { plan: 'STANDARD' }).expect(201);
    expect(gateway.customers).toHaveLength(1);
    expect(await testPrisma.auditLog.count({ where: { action: 'billing.checkout_started' } })).toBe(
      2,
    );
  });

  it('activates from signed webhooks, applies each delivery once, and records charges', async () => {
    const { subscription } = await subscribe('PRO');
    let h = await hospital();
    expect(h).toMatchObject({
      plan: 'PRO',
      dodoSubscriptionId: subscription.id,
      dodoSubscriptionStatus: 'active',
      paidUntil: subscription.nextBillingAt,
    });
    const overview = (await admin.get(path).expect(200)).body;
    expect(overview.subscription).toMatchObject({
      state: 'ACTIVE',
      card: { status: 'active', live: true, cancelAtPeriodEnd: false },
    });
    // A trial start is a card check, not a charge: nothing in the history yet.
    expect(overview.payments).toEqual([]);

    // Dodo retries the same delivery: applied once.
    const replay = signedDelivery('subscription.active', subscriptionData(subscription));
    for (let i = 0; i < 2; i += 1) {
      await request(ctx.app)
        .post('/api/v1/webhooks/dodo')
        .set('Content-Type', 'application/json')
        .set(replay.headers)
        .send(replay.body)
        .expect(200);
    }
    expect(
      await testPrisma.billingWebhookEvent.count({ where: { id: replay.headers['webhook-id'] } }),
    ).toBe(1);

    // The trial ends: the first charge, then the renewed subscription.
    const periodEnd = addMonths(subscription.nextBillingAt, 1);
    const charge: ProviderPayment = {
      id: 'pay_renewal_1',
      status: 'succeeded',
      subscriptionId: subscription.id,
      customerId: subscription.customerId,
      metadata: subscription.metadata,
      totalAmount: 8_000,
      currency: 'USD',
      settlementAmount: 8_000,
      settlementCurrency: 'USD',
      cardNetwork: 'VISA',
      cardLast4: '4242',
      failureReason: null,
      servicePeriod: { startsAt: subscription.nextBillingAt, endsAt: periodEnd },
    };
    await webhook('payment.succeeded', paymentData(charge)).expect(200);
    // The same charge again under another delivery id: still one payment, one receipt.
    await webhook('payment.succeeded', paymentData(charge)).expect(200);
    await webhook(
      'subscription.renewed',
      subscriptionData({ ...subscription, nextBillingAt: periodEnd }),
    ).expect(200);

    h = await hospital();
    expect(h.paidUntil).toEqual(periodEnd);
    const payments = (await admin.get(path)).body.payments;
    expect(payments).toMatchObject([
      {
        method: 'DODO',
        status: 'SUCCEEDED',
        plan: 'PRO',
        amount: 8_000,
        currency: 'USD',
        card: 'VISA •••• 4242',
        periodStart: subscription.nextBillingAt.toISOString(),
        periodEnd: periodEnd.toISOString(),
      },
    ]);
    const receipts = ctx.mailer.sent.filter((m) => m.subject.includes('payment received'));
    expect(receipts).toHaveLength(1);
    expect(receipts[0]!.text).toContain('$80');
    expect(
      await testPrisma.auditLog.count({ where: { action: 'billing.payment_succeeded' } }),
    ).toBe(1);

    // Subscribed: change the plan instead of a second subscription.
    const again = await admin.post(`${path}/checkout`, { plan: 'STARTER' }).expect(409);
    expect(again.body.error.code).toBe('SUBSCRIPTION_EXISTS');
  });

  it('records a card that paid in another currency at its USD settlement', async () => {
    const { subscription } = await subscribe('STARTER');
    const charge = (id: string, settlementCurrency: string): ProviderPayment => ({
      id,
      status: 'succeeded',
      subscriptionId: subscription.id,
      customerId: subscription.customerId,
      metadata: subscription.metadata,
      totalAmount: 14_500, // Rwandan francs (no minor unit), Dodo's adaptive pricing
      currency: 'RWF',
      settlementAmount: 1_099,
      settlementCurrency,
      cardNetwork: 'VISA',
      cardLast4: '4242',
      failureReason: null,
      servicePeriod: { startsAt: new Date(), endsAt: addMonths(new Date(), 1) },
    });
    await webhook('payment.succeeded', paymentData(charge('pay_rwf', 'USD'))).expect(200);
    // No USD settlement reported: kept as charged, and left out of the USD totals.
    await webhook('payment.succeeded', paymentData(charge('pay_eur', 'EUR'))).expect(200);

    const payments = await testPrisma.payment.findMany({ orderBy: { providerRef: 'asc' } });
    expect(payments.map((p) => [p.providerRef, p.amount, p.currency])).toEqual([
      ['pay_eur', 14_500, 'RWF'],
      ['pay_rwf', 1_099, 'USD'],
    ]);
  });

  it('a declined renewal leaves the period behind (grace, then paused); old events are ignored', async () => {
    const { subscription } = await subscribe('STANDARD');
    const paidUntil = (await hospital()).paidUntil;
    const sentAt = new Date();

    const declined: ProviderPayment = {
      id: 'pay_declined',
      status: 'failed',
      subscriptionId: subscription.id,
      customerId: subscription.customerId,
      metadata: {},
      totalAmount: 3_000,
      currency: 'USD',
      settlementAmount: null,
      settlementCurrency: null,
      cardNetwork: 'MASTERCARD',
      cardLast4: '0002',
      failureReason: 'card_declined',
      servicePeriod: null,
    };
    await webhook(
      'payment.failed',
      paymentData(declined, { status: 'failed', error_code: 'card_declined', service_periods: [] }),
    ).expect(200);
    await webhook(
      'subscription.on_hold',
      subscriptionData({ ...subscription, status: 'on_hold' }),
      {
        timestamp: sentAt,
      },
    ).expect(200);
    // An earlier "active" delivered late must not undo the hold.
    await webhook('subscription.active', subscriptionData(subscription), {
      timestamp: new Date(sentAt.getTime() - 60_000),
    }).expect(200);

    const h = await hospital();
    expect(h).toMatchObject({ dodoSubscriptionStatus: 'on_hold', paidUntil });
    expect(subscriptionTimes(h, new Date(paidUntil!.getTime() + 3 * DAY)).state).toBe('GRACE');
    expect(subscriptionTimes(h, new Date(paidUntil!.getTime() + 8 * DAY)).state).toBe('PAUSED');
    const [payment] = (await admin.get(path)).body.payments;
    expect(payment).toMatchObject({
      status: 'FAILED',
      failureReason: 'card_declined',
      card: 'MASTERCARD •••• 0002',
    });
    // A held subscription is still the hospital's: fixed through the portal, not a new checkout.
    expect((await admin.get(path)).body.subscription.card).toMatchObject({ live: true });
    await admin.post(`${path}/checkout`, { plan: 'STANDARD' }).expect(409);
  });

  it('rejects unsigned or tampered webhooks, refuses unreadable ones, and is off without a secret', async () => {
    const forged = signedDelivery(
      'subscription.active',
      { subscription_id: 'sub_x' },
      { secret: `whsec_${Buffer.from('not-the-secret').toString('base64')}` },
    );
    await request(ctx.app)
      .post('/api/v1/webhooks/dodo')
      .set('Content-Type', 'application/json')
      .set(forged.headers)
      .send(forged.body)
      .expect(401);
    await request(ctx.app)
      .post('/api/v1/webhooks/dodo')
      .set('Content-Type', 'application/json')
      .send('{}')
      .expect(401);
    // Signed, but not a subscription we can read: 400, nothing stored.
    await webhook('subscription.active', { subscription_id: 'sub_x' }).expect(400);
    expect(await testPrisma.billingWebhookEvent.count()).toBe(0);
    // Unhandled event types are acknowledged.
    await webhook('dispute.opened', { dispute_id: 'dsp_1' }).expect(200);

    const off = createTestApp();
    await webhook('subscription.active', {}, undefined, off.app).expect(404);
  });

  it('changes the plan, cancels at period end and back, and opens the card portal', async () => {
    const { subscription } = await subscribe('PRO');

    const changed = await admin.post(`${path}/plan`, { plan: 'STARTER' }).expect(200);
    expect(gateway.planChanges).toEqual([{ subscriptionId: subscription.id, plan: 'STARTER' }]);
    // Read back from Dodo straight away; the plan_changed webhook then finds nothing new.
    expect(changed.body.subscription.plan).toBe('STARTER');

    const cancelling = await admin
      .patch(`${path}/subscription`, { cancelAtPeriodEnd: true })
      .expect(200);
    expect(cancelling.body.subscription.card).toMatchObject({
      cancelAtPeriodEnd: true,
      nextBillingAt: subscription.nextBillingAt.toISOString(),
    });
    const kept = await admin
      .patch(`${path}/subscription`, { cancelAtPeriodEnd: false })
      .expect(200);
    expect(kept.body.subscription.card.cancelAtPeriodEnd).toBe(false);

    const portal = await admin.post(`${path}/portal`).expect(200);
    expect(new URL(portal.body.url).searchParams.get('customer')).toBe(subscription.customerId);

    for (const call of [
      f.reception.post(`${path}/plan`, { plan: 'PRO' }),
      f.reception.patch(`${path}/subscription`, { cancelAtPeriodEnd: true }),
      f.reception.post(`${path}/portal`),
    ]) {
      await call.expect(403);
    }
  });

  it('checks who subscribes, exemption, a subscription to change, and that the plan fits', async () => {
    await f.reception.post(`${path}/checkout`, { plan: 'PRO' }).expect(403);
    await admin.post(`${path}/checkout`, { plan: 'GOLD' }).expect(400);
    // Reception sees the state (for the banner), not the payments.
    const seen = await f.reception.get(path).expect(200);
    expect(seen.body.payments).toBeNull();
    const none = await admin.post(`${path}/plan`, { plan: 'PRO' }).expect(409);
    expect(none.body.error.code).toBe('NO_SUBSCRIPTION');
    await admin.post(`${path}/portal`).expect(409);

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
    const small = await admin.post(`${path}/checkout`, { plan: 'STARTER' }).expect(409);
    expect(small.body.error).toMatchObject({
      code: 'PLAN_TOO_SMALL',
      details: { doctors: 6, maxDoctors: 5 },
    });
    expect(gateway.checkouts).toHaveLength(0);

    await testPrisma.hospital.update({
      where: { id: f.hospitalId },
      data: { billingExempt: true },
    });
    const exempt = await admin.post(`${path}/checkout`, { plan: 'PRO' }).expect(409);
    expect(exempt.body.error.code).toBe('BILLING_EXEMPT');
  });

  it('the sweep re-reads live subscriptions from Dodo when webhooks are lost', async () => {
    const { subscription } = await subscribe('STANDARD');
    const logger = pino({ level: 'silent' });
    const billing = createBillingService({
      prisma: testPrisma,
      gateway,
      audit: createAuditLogger(createAuditRepo(testPrisma), logger),
      mailer: new FakeMailer(),
      clock: () => new Date(),
      logger,
      webUrl: 'http://localhost:3000',
    });
    // Just synced: nothing to do.
    expect(await billing.reconcileSubscriptions()).toEqual({ checked: 0, failed: 0 });

    // The renewal failed at Dodo and the webhook never arrived.
    gateway.subscriptions.set(subscription.id, { ...subscription, status: 'on_hold' });
    await testPrisma.hospital.update({
      where: { id: f.hospitalId },
      data: { dodoSyncedAt: new Date(Date.now() - 2 * DAY) },
    });
    expect(await billing.reconcileSubscriptions()).toEqual({ checked: 1, failed: 0 });
    expect((await hospital()).dodoSubscriptionStatus).toBe('on_hold');
  });

  it('an auto-renewing card gets no “ends soon” email; one being cancelled does', async () => {
    const { subscription } = await subscribe('STANDARD');
    const mailer = new FakeMailer();
    const logger = pino({ level: 'silent' });
    const billing = createBillingService({
      prisma: testPrisma,
      gateway,
      audit: createAuditLogger(createAuditRepo(testPrisma), logger),
      mailer,
      clock: () => new Date(),
      logger,
      webUrl: 'http://localhost:3000',
    });
    // The trial (now Dodo's) ends in 10 days; move the next charge into the warning window.
    const soon = new Date(Date.now() + 5 * DAY);
    gateway.subscriptions.set(subscription.id, { ...subscription, nextBillingAt: soon });
    await webhook(
      'subscription.updated',
      subscriptionData({ ...subscription, nextBillingAt: soon }),
    ).expect(200);
    await testPrisma.hospital.update({
      where: { id: f.hospitalId },
      data: { paidUntil: soon, trialEndsAt: null },
    });
    expect(await billing.sendNotices()).toEqual({ sent: 0 });

    await admin.patch(`${path}/subscription`, { cancelAtPeriodEnd: true }).expect(200);
    expect(await billing.sendNotices()).toEqual({ sent: 1 });
    expect(mailer.sent[0]?.subject).toBe('Hospital A: your MediAgent subscription ends soon');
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
    expect(res.body.totals).toMatchObject({ byState: { EXEMPT: 2 }, monthlyRecurringCents: 0 });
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
        amountCents: 36_000,
        note: 'Bank transfer BK-123',
      })
      .expect(201);
    expect(paid.body.hospital.subscription.state).toBe('ACTIVE');
    expect(paid.body.payments[0]).toMatchObject({
      method: 'MANUAL',
      status: 'SUCCEEDED',
      months: 12,
      amount: 36_000,
      currency: 'USD',
    });
    const overview = (await superAdmin.get('/api/v1/platform/hospitals')).body;
    expect(overview.totals).toMatchObject({
      monthlyRecurringCents: 3_000,
      collectedLast30DaysCents: 36_000,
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
