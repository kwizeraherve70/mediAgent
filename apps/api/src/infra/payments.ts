import { randomUUID } from 'node:crypto';

import DodoPayments from 'dodopayments';
import { Webhook } from 'standardwebhooks';
import { z } from 'zod';

import {
  CARD_SUBSCRIPTION_STATUSES,
  PLANS,
  PLAN_TIERS,
  type CardSubscriptionStatus,
  type PlanTier,
} from '@mediagent/shared';

import type { Env } from '@/config/env';

/**
 * Card subscriptions through Dodo Payments (docs.dodopayments.com and the `dodopayments` SDK
 * types, read 2026-11-27). The flow:
 *
 * 1. We create a Dodo customer for the hospital, then a Checkout Session for the plan's
 *    subscription product. The admin pays on Dodo's hosted page and returns to the billing page.
 * 2. Dodo reports the outcome with signed webhooks (Standard Webhooks): `subscription.*` events
 *    carry the subscription, `payment.*` events each charge. Webhooks are the source of truth;
 *    the browser redirect is not.
 * 3. Plan changes, cancelling at period end and the customer portal (card, invoices) are API
 *    calls on the subscription.
 *
 * The rest of the API sees only the normalised types below, never Dodo's SDK objects.
 */

/** A subscription as Dodo reports it, normalised. */
export interface ProviderSubscription {
  id: string;
  customerId: string;
  productId: string;
  status: CardSubscriptionStatus;
  /** The next charge, i.e. the end of the period already paid for (or of the trial). */
  nextBillingAt: Date;
  cancelAtPeriodEnd: boolean;
  metadata: Record<string, unknown>;
}

export type ProviderPaymentStatus = 'succeeded' | 'failed' | 'processing';

/** A charge as Dodo reports it, normalised. */
export interface ProviderPayment {
  id: string;
  status: ProviderPaymentStatus;
  subscriptionId: string | null;
  customerId: string | null;
  metadata: Record<string, unknown>;
  /** In the currency's smallest unit, tax included. */
  totalAmount: number;
  currency: string;
  settlementAmount: number | null;
  settlementCurrency: string | null;
  cardNetwork: string | null;
  cardLast4: string | null;
  failureReason: string | null;
  /** What this charge paid for (set on success for new, renewal and plan-change charges). */
  servicePeriod: { startsAt: Date; endsAt: Date } | null;
}

/** A verified webhook delivery, normalised. Unhandled event types come through as `other`. */
export type ProviderEvent = { id: string; type: string; timestamp: Date } & (
  | { kind: 'subscription'; subscription: ProviderSubscription }
  | { kind: 'payment'; payment: ProviderPayment }
  | { kind: 'other' }
);

export interface PaymentGateway {
  readonly name: 'dodo' | 'fake';
  /** The plan a Dodo product stands for; null for a product we do not sell. */
  planFor(productId: string): PlanTier | null;
  createCustomer(input: { email: string; name: string; hospitalId: string }): Promise<string>;
  createCheckout(input: {
    customerId: string;
    plan: PlanTier;
    hospitalId: string;
    /** Days before the first charge (what is left of the trial or a paid period). */
    trialDays: number;
    returnUrl: string;
  }): Promise<{ sessionId: string; checkoutUrl: string }>;
  getSubscription(subscriptionId: string): Promise<ProviderSubscription>;
  /** Prorated, applied now; refused by Dodo (nothing changes) when the charge fails. */
  changePlan(subscriptionId: string, plan: PlanTier): Promise<void>;
  setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean): Promise<void>;
  /** A short-lived link to Dodo's customer portal: card, invoices, cancellation. */
  customerPortalUrl(customerId: string, returnUrl: string): Promise<string>;
  /** Development fake only: events it produces by itself (Dodo sends real ones by webhook). */
  onEvent?(listener: (event: ProviderEvent) => Promise<void>): void;
}

// ---------- amounts ----------

/** ISO 4217 currencies without minor units (Dodo amounts are in the smallest unit). */
const ZERO_DECIMAL = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV',
  'XAF', 'XOF', 'XPF',
]); // prettier-ignore
const THREE_DECIMAL = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

/** A Dodo amount (smallest unit) in whole units of its currency. */
export function toMajorUnits(amount: number, currency: string) {
  const code = currency.toUpperCase();
  const decimals = ZERO_DECIMAL.has(code) ? 0 : THREE_DECIMAL.has(code) ? 3 : 2;
  return amount / 10 ** decimals;
}

// ---------- webhook payloads ----------

const metadataSchema = z.record(z.string(), z.unknown()).catch({});

/** The fields we use of Dodo's Subscription object; everything else is ignored. */
const subscriptionDataSchema = z.object({
  subscription_id: z.string().min(1),
  status: z.enum(CARD_SUBSCRIPTION_STATUSES),
  product_id: z.string().min(1),
  customer: z.object({ customer_id: z.string().min(1) }),
  next_billing_date: z.iso.datetime({ offset: true }),
  cancel_at_next_billing_date: z.boolean().default(false),
  metadata: metadataSchema.default({}),
});

/** The fields we use of Dodo's Payment object. */
const paymentDataSchema = z.object({
  payment_id: z.string().min(1),
  status: z.string().nullish(),
  subscription_id: z.string().nullish(),
  subscription_ids: z.array(z.string()).nullish(),
  customer: z.object({ customer_id: z.string() }).partial().nullish(),
  metadata: metadataSchema.default({}),
  total_amount: z.number().int(),
  currency: z.string().min(3),
  settlement_amount: z.number().int().nullish(),
  settlement_currency: z.string().nullish(),
  card_network: z.string().nullish(),
  card_last_four: z.string().nullish(),
  error_code: z.string().nullish(),
  error_message: z.string().nullish(),
  service_periods: z
    .array(
      z.object({
        subscription_id: z.string(),
        starts_at: z.iso.datetime({ offset: true }),
        ends_at: z.iso.datetime({ offset: true }),
      }),
    )
    .nullish(),
});

const envelopeSchema = z.object({
  type: z.string().min(1),
  timestamp: z.iso.datetime({ offset: true }),
  data: z.record(z.string(), z.unknown()),
});

export function parseSubscription(data: unknown): ProviderSubscription {
  const s = subscriptionDataSchema.parse(data);
  return {
    id: s.subscription_id,
    customerId: s.customer.customer_id,
    productId: s.product_id,
    status: s.status,
    nextBillingAt: new Date(s.next_billing_date),
    cancelAtPeriodEnd: s.cancel_at_next_billing_date,
    metadata: s.metadata,
  };
}

function parsePayment(data: unknown, type: string): ProviderPayment {
  const p = paymentDataSchema.parse(data);
  const subscriptionId = p.subscription_id ?? p.subscription_ids?.[0] ?? null;
  const period =
    p.service_periods?.find((sp) => sp.subscription_id === subscriptionId) ??
    p.service_periods?.[0];
  const status: ProviderPaymentStatus =
    type === 'payment.succeeded'
      ? 'succeeded'
      : type === 'payment.failed' || type === 'payment.cancelled'
        ? 'failed'
        : 'processing';
  return {
    id: p.payment_id,
    status,
    subscriptionId,
    customerId: p.customer?.customer_id ?? null,
    metadata: p.metadata,
    totalAmount: p.total_amount,
    currency: p.currency.toUpperCase(),
    settlementAmount: p.settlement_amount ?? null,
    settlementCurrency: p.settlement_currency?.toUpperCase() ?? null,
    cardNetwork: p.card_network ?? null,
    cardLast4: p.card_last_four ?? null,
    failureReason:
      status === 'failed'
        ? (p.error_code ?? (type === 'payment.cancelled' ? 'cancelled' : 'declined'))
        : null,
    servicePeriod: period
      ? { startsAt: new Date(period.starts_at), endsAt: new Date(period.ends_at) }
      : null,
  };
}

export class WebhookSignatureError extends Error {}

/**
 * Verifies a Dodo webhook (Standard Webhooks: HMAC-SHA256 over `id.timestamp.body`, timestamps
 * within 5 minutes) against the raw body, then parses it. `standardwebhooks` is the library the
 * SDK's `webhooks.unwrap` uses; it is called directly because `unwrap` skips verification when
 * no headers are given.
 */
export function verifyDodoWebhook(
  rawBody: string,
  headers: { id?: string; signature?: string; timestamp?: string },
  secret: string,
): ProviderEvent {
  if (!headers.id || !headers.signature || !headers.timestamp) {
    throw new WebhookSignatureError('Missing webhook headers');
  }
  try {
    new Webhook(secret).verify(rawBody, {
      'webhook-id': headers.id,
      'webhook-signature': headers.signature,
      'webhook-timestamp': headers.timestamp,
    });
  } catch {
    throw new WebhookSignatureError('Invalid webhook signature');
  }
  return parseEvent(headers.id, JSON.parse(rawBody));
}

/** A verified payload as a ProviderEvent. Throws (ZodError) on a payload we cannot read. */
export function parseEvent(id: string, payload: unknown): ProviderEvent {
  const envelope = envelopeSchema.parse(payload);
  const base = { id, type: envelope.type, timestamp: new Date(envelope.timestamp) };
  if (envelope.type.startsWith('subscription.')) {
    return { ...base, kind: 'subscription', subscription: parseSubscription(envelope.data) };
  }
  if (
    envelope.type === 'payment.succeeded' ||
    envelope.type === 'payment.failed' ||
    envelope.type === 'payment.cancelled' ||
    envelope.type === 'payment.processing'
  ) {
    return { ...base, kind: 'payment', payment: parsePayment(envelope.data, envelope.type) };
  }
  return { ...base, kind: 'other' };
}

// ---------- Dodo ----------

type Products = Record<PlanTier, string>;

function planLookup(products: Products) {
  return (productId: string) => PLAN_TIERS.find((tier) => products[tier] === productId) ?? null;
}

export function createDodoGateway(config: {
  apiKey: string;
  environment: 'test_mode' | 'live_mode';
  products: Products;
  /** Tests point this at a local server. */
  baseURL?: string;
}): PaymentGateway {
  const client = new DodoPayments({
    bearerToken: config.apiKey,
    environment: config.environment,
    ...(config.baseURL && { baseURL: config.baseURL }),
    // The SDK retries connection errors, 408/409/429 and 5xx twice with backoff.
    timeout: 20_000,
    maxRetries: 2,
  });

  return {
    name: 'dodo',
    planFor: planLookup(config.products),

    async createCustomer({ email, name, hospitalId }) {
      const customer = await client.customers.create({
        email,
        name,
        metadata: { hospital_id: hospitalId },
      });
      return customer.customer_id;
    },

    async createCheckout({ customerId, plan, hospitalId, trialDays, returnUrl }) {
      const session = await client.checkoutSessions.create({
        product_cart: [{ product_id: config.products[plan], quantity: 1 }],
        customer: { customer_id: customerId },
        // Set explicitly: otherwise the currency follows the payer's IP and is locked at the
        // first charge. Rwandan clinics, priced in RWF.
        billing_address: { country: 'RW' },
        allowed_payment_method_types: ['credit', 'debit'],
        ...(trialDays > 0 && { subscription_data: { trial_period_days: trialDays } }),
        metadata: { hospital_id: hospitalId, plan },
        return_url: returnUrl,
      });
      if (!session.checkout_url) throw new Error('Dodo returned no checkout URL');
      return { sessionId: session.session_id, checkoutUrl: session.checkout_url };
    },

    async getSubscription(subscriptionId) {
      return parseSubscription(await client.subscriptions.retrieve(subscriptionId));
    },

    async changePlan(subscriptionId, plan) {
      await client.subscriptions.changePlan(subscriptionId, {
        product_id: config.products[plan],
        quantity: 1,
        // Charge (or credit) the difference for the rest of the period, now.
        proration_billing_mode: 'prorated_immediately',
        effective_at: 'immediately',
        // Sent explicitly: the default differs between Dodo's schema and its guide.
        on_payment_failure: 'prevent_change',
      });
    },

    async setCancelAtPeriodEnd(subscriptionId, cancel) {
      await client.subscriptions.update(subscriptionId, { cancel_at_next_billing_date: cancel });
    },

    async customerPortalUrl(customerId, returnUrl) {
      const session = await client.customers.customerPortal.create(customerId, {
        return_url: returnUrl,
      });
      return session.link;
    },
  };
}

// ---------- fake (development and tests) ----------

export const FAKE_PRODUCTS: Products = {
  STARTER: 'pdt_fake_starter',
  STANDARD: 'pdt_fake_standard',
  PRO: 'pdt_fake_pro',
};

const DAY_MS = 86_400_000;

/**
 * No money moves. A checkout returns straight to `returnUrl` with `fake_checkout=<session>`;
 * `settleAfterMs` later the fake activates the subscription and reports a first charge to its
 * listener, as Dodo's webhooks would. Tests pass `settleAfterMs: null` and drive it with
 * `complete` and signed webhooks.
 */
export function createFakePaymentGateway(options: { settleAfterMs?: number | null } = {}) {
  const settleAfterMs = options.settleAfterMs === undefined ? 3_000 : options.settleAfterMs;
  const listeners: ((event: ProviderEvent) => Promise<void>)[] = [];
  const sessions = new Map<
    string,
    { customerId: string; plan: PlanTier; hospitalId: string; trialDays: number }
  >();
  const subscriptions = new Map<string, ProviderSubscription>();
  const planFor = planLookup(FAKE_PRODUCTS);

  const emit = async (event: ProviderEvent) => {
    for (const listener of listeners) await listener(event);
  };

  const gateway = {
    name: 'fake' as const,
    planFor,
    customers: [] as { id: string; email: string; name: string; hospitalId: string }[],
    checkouts: [] as { sessionId: string; plan: PlanTier; trialDays: number; returnUrl: string }[],
    planChanges: [] as { subscriptionId: string; plan: PlanTier }[],
    subscriptions,

    async createCustomer(input: { email: string; name: string; hospitalId: string }) {
      const id = `cus_fake_${randomUUID().slice(0, 8)}`;
      gateway.customers.push({ id, ...input });
      return id;
    },

    async createCheckout(input: Parameters<PaymentGateway['createCheckout']>[0]) {
      const sessionId = `cks_fake_${randomUUID().slice(0, 8)}`;
      sessions.set(sessionId, input);
      gateway.checkouts.push({ sessionId, ...input });
      const url = new URL(input.returnUrl);
      url.searchParams.set('fake_checkout', sessionId);
      if (settleAfterMs !== null) {
        setTimeout(() => {
          void gateway.complete(sessionId).then(async ({ subscription, payment }) => {
            const timestamp = new Date();
            await emit({
              id: `evt_${randomUUID()}`,
              type: 'subscription.active',
              timestamp,
              kind: 'subscription',
              subscription,
            });
            if (payment) {
              await emit({
                id: `evt_${randomUUID()}`,
                type: 'payment.succeeded',
                timestamp,
                kind: 'payment',
                payment,
              });
            }
          });
        }, settleAfterMs).unref();
      }
      return { sessionId, checkoutUrl: url.toString() };
    },

    /**
     * The payer finished checkout: an active subscription and, without a trial, its first
     * charge. Returns them for tests to report by webhook.
     */
    async complete(sessionId: string, now = new Date()) {
      const session = sessions.get(sessionId);
      if (!session) throw new Error(`Unknown fake checkout ${sessionId}`);
      const trialEnd = new Date(now.getTime() + session.trialDays * DAY_MS);
      const periodEnd = new Date(now);
      periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
      const subscription: ProviderSubscription = {
        id: `sub_fake_${randomUUID().slice(0, 8)}`,
        customerId: session.customerId,
        productId: FAKE_PRODUCTS[session.plan],
        status: 'active',
        nextBillingAt: session.trialDays > 0 ? trialEnd : periodEnd,
        cancelAtPeriodEnd: false,
        metadata: { hospital_id: session.hospitalId, plan: session.plan },
      };
      subscriptions.set(subscription.id, subscription);
      const payment: ProviderPayment | null =
        session.trialDays > 0
          ? null
          : {
              id: `pay_fake_${randomUUID().slice(0, 8)}`,
              status: 'succeeded',
              subscriptionId: subscription.id,
              customerId: session.customerId,
              metadata: subscription.metadata,
              totalAmount: PLANS[session.plan].monthlyPriceRwf,
              currency: 'RWF',
              settlementAmount: null,
              settlementCurrency: null,
              cardNetwork: 'VISA',
              cardLast4: '4242',
              failureReason: null,
              servicePeriod: { startsAt: now, endsAt: periodEnd },
            };
      return { subscription, payment };
    },

    async getSubscription(subscriptionId: string) {
      const subscription = subscriptions.get(subscriptionId);
      if (!subscription) throw new Error(`Unknown fake subscription ${subscriptionId}`);
      return { ...subscription };
    },

    async changePlan(subscriptionId: string, plan: PlanTier) {
      const subscription = await gateway.getSubscription(subscriptionId);
      gateway.planChanges.push({ subscriptionId, plan });
      subscriptions.set(subscriptionId, { ...subscription, productId: FAKE_PRODUCTS[plan] });
    },

    async setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean) {
      const subscription = await gateway.getSubscription(subscriptionId);
      subscriptions.set(subscriptionId, { ...subscription, cancelAtPeriodEnd: cancel });
    },

    async customerPortalUrl(customerId: string, returnUrl: string) {
      const url = new URL('https://test.customer.dodopayments.com/fake-portal');
      url.searchParams.set('customer', customerId);
      url.searchParams.set('return_url', returnUrl);
      return url.toString();
    },

    onEvent(listener: (event: ProviderEvent) => Promise<void>) {
      listeners.push(listener);
    },
  };
  return gateway satisfies PaymentGateway;
}
export type FakePaymentGateway = ReturnType<typeof createFakePaymentGateway>;

/** The gateway the environment asks for (composition root and worker). */
export function createPaymentGatewayFromEnv(env: Env): PaymentGateway {
  if (env.PAYMENTS_PROVIDER === 'dodo') {
    return createDodoGateway({
      apiKey: env.DODO_PAYMENTS_API_KEY!,
      environment: env.DODO_PAYMENTS_ENVIRONMENT,
      products: {
        STARTER: env.DODO_PRODUCT_STARTER!,
        STANDARD: env.DODO_PRODUCT_STANDARD!,
        PRO: env.DODO_PRODUCT_PRO!,
      },
    });
  }
  return createFakePaymentGateway();
}
