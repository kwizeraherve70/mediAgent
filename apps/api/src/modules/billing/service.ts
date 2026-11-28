import { z } from 'zod';

import type {
  ConversationChannel,
  HospitalModel as Hospital,
  PaymentModel as Payment,
  PrismaClient,
} from '@mediagent/db';
import {
  BILLING_CURRENCY,
  ENDING_SOON_DAYS,
  LIVE_CARD_SUBSCRIPTION_STATUSES,
  PLANS,
  PLAN_TIERS,
  formatMoney,
  type BillingOverviewDto,
  type BillingPortalDto,
  type ChangePlanInput,
  type CheckoutSessionDto,
  type ManualPaymentInput,
  type PaymentDto,
  type PlanChannel,
  type PlanTier,
  type PlatformHospitalDetailDto,
  type PlatformHospitalDto,
  type PlatformOverviewDto,
  type StartCheckoutInput,
  type SubscriptionDto,
  type SubscriptionState,
  type UpdateCardSubscriptionInput,
  type UpdateSubscriptionInput,
} from '@mediagent/shared';

import type { Mailer } from '@/infra/messaging';
import {
  type PaymentGateway,
  type ProviderEvent,
  type ProviderPayment,
  type ProviderSubscription,
} from '@/infra/payments';
import type { Clock } from '@/lib/clock';
import { isUniqueViolation } from '@/lib/db-errors';
import { AppError } from '@/lib/errors';
import type { Logger } from '@/lib/logger';
import { localToUtc, utcToLocalDate } from '@/lib/time';
import type { AuditLogger } from '@/modules/audit/service';
import type { TenantContext } from '@/types/auth';

import { addMonths, planIncludes, servicesOn, subscriptionTimes } from './access';
import { billingTemplates } from './templates';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Dodo's limit on trial_period_days. */
const MAX_TRIAL_DAYS = 10_000;

export type AssistantDecision =
  | { allowed: true }
  | { allowed: false; reason: 'PAUSED' | 'CHANNEL_NOT_IN_PLAN' | 'MONTHLY_LIMIT' };

/** Whether the assistant may answer: used by the web chat, WhatsApp and voice channels. */
export interface AssistantAccess {
  /**
   * With `conversation`, whether the assistant may keep answering in it (it counts against the
   * month it started in); without, whether a new conversation may start.
   */
  check(
    hospitalId: string,
    channel: PlanChannel,
    conversation?: { createdAt: Date },
  ): Promise<AssistantDecision>;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const isLive = (status: string | null) =>
  status !== null && (LIVE_CARD_SUBSCRIPTION_STATUSES as readonly string[]).includes(status);
const uuidSchema = z.uuid();
const planSchema = z.enum(PLAN_TIERS);

export function toPaymentDto(p: Payment): PaymentDto {
  return {
    id: p.id,
    plan: p.plan,
    months: p.months,
    amount: p.amount,
    currency: p.currency,
    method: p.method,
    status: p.status,
    card:
      p.network || p.cardLast4
        ? [p.network?.toUpperCase(), p.cardLast4 && `•••• ${p.cardLast4}`].filter(Boolean).join(' ')
        : null,
    failureReason: p.failureReason,
    note: p.note,
    periodStart: iso(p.periodStart),
    periodEnd: iso(p.periodEnd),
    createdAt: p.createdAt.toISOString(),
    processedAt: iso(p.processedAt),
  };
}

const notFound = () => new AppError('HOSPITAL_NOT_FOUND', 404, 'Hospital not found');
const providerError = () =>
  new AppError(
    'PAYMENT_PROVIDER_ERROR',
    502,
    'The payment service did not accept the request. Please try again in a moment.',
  );

/**
 * Plans, limits and payments (Phase 12). Hospitals pay by card through a Dodo Payments
 * subscription (PaymentGateway). Dodo is the source of truth for the subscription: its webhooks,
 * an API read after each change, and a reconciliation sweep all feed `applySubscription`, which
 * mirrors it onto the hospital. An active subscription sets `paidUntil` to its next billing date,
 * so access keeps following the dates (modules/billing/access.ts): a failed renewal leaves
 * `paidUntil` behind, and the hospital moves to grace, then paused, on its own.
 */
export function createBillingService(deps: {
  prisma: PrismaClient;
  gateway: PaymentGateway;
  audit: AuditLogger;
  mailer: Mailer;
  clock: Clock;
  logger: Logger;
  webUrl: string;
}) {
  const { prisma, gateway, audit, mailer, clock, logger } = deps;
  const billingLink = (locale: string) =>
    `${deps.webUrl.replace(/\/+$/, '')}/${locale}/dashboard/admin/billing`;

  async function hospitalOrThrow(hospitalId: string) {
    const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId } });
    if (!hospital) throw notFound();
    return hospital;
  }

  /** Start of the current calendar month in the hospital's time zone. */
  function monthStart(timeZone: string, now: Date) {
    return localToUtc(`${utcToLocalDate(now, timeZone).slice(0, 7)}-01`, 0, timeZone);
  }

  const countDoctors = (hospitalId: string) =>
    prisma.doctor.count({
      where: {
        hospitalId,
        user: { isActive: true, memberships: { some: { hospitalId, isActive: true } } },
      },
    });

  const countConversations = (hospitalId: string, from: Date, until?: Date) =>
    prisma.conversation.count({
      where: { hospitalId, createdAt: { gte: from, ...(until && { lte: until }) } },
    });

  async function subscriptionOf(hospital: Hospital): Promise<SubscriptionDto> {
    const now = clock();
    const times = subscriptionTimes(hospital, now);
    const [doctors, conversationsThisMonth] = await Promise.all([
      countDoctors(hospital.id),
      countConversations(hospital.id, monthStart(hospital.timezone, now)),
    ]);
    const status = hospital.dodoSubscriptionStatus as ProviderSubscription['status'] | null;
    return {
      plan: hospital.plan,
      state: times.state,
      billingExempt: hospital.billingExempt,
      trialEndsAt: iso(hospital.trialEndsAt),
      paidUntil: iso(hospital.paidUntil),
      periodEnd: iso(times.periodEnd),
      pausesAt: iso(times.pausesAt),
      card: status
        ? {
            status,
            live: isLive(status),
            cancelAtPeriodEnd: hospital.dodoCancelAtPeriodEnd,
            nextBillingAt: iso(hospital.dodoNextBillingAt),
          }
        : null,
      usage: { doctors, conversationsThisMonth },
    };
  }

  async function adminsOf(hospitalId: string) {
    const memberships = await prisma.membership.findMany({
      where: { hospitalId, role: 'HOSPITAL_ADMIN', isActive: true, user: { isActive: true } },
      select: { user: { select: { email: true, fullName: true, locale: true } } },
    });
    return memberships.map((m) => m.user);
  }

  async function emailAdmins(
    hospital: Hospital,
    build: (
      t: ReturnType<typeof billingTemplates>,
      locale: string,
    ) => { subject: string; text: string },
  ) {
    for (const admin of await adminsOf(hospital.id)) {
      const message = build(billingTemplates(admin.locale), admin.locale);
      await mailer
        .send({ to: admin.email, ...message })
        .catch((error: unknown) => logger.warn({ err: error }, 'billing email not sent'));
    }
  }

  const formatDate = (d: Date, locale: string, timeZone: string) =>
    new Intl.DateTimeFormat(locale === 'rw' ? 'en-GB' : locale, {
      dateStyle: 'long',
      timeZone,
    }).format(d);

  async function sendReceipt(hospital: Hospital, payment: Payment) {
    await emailAdmins(hospital, (t, locale) => ({
      subject: t.receiptSubject(hospital.name),
      text: t.receiptText(
        hospital.name,
        formatMoney(payment.amount, payment.currency, locale === 'rw' ? 'en' : locale),
        payment.plan,
        formatDate(hospital.paidUntil ?? payment.periodEnd ?? clock(), locale, hospital.timezone),
      ),
    }));
  }

  /** Throws when the plan has fewer doctor places than the hospital uses. */
  async function assertFits(hospitalId: string, plan: PlanTier) {
    const max = PLANS[plan].maxDoctors;
    if (max === null) return;
    const doctors = await countDoctors(hospitalId);
    if (doctors > max) {
      throw new AppError(
        'PLAN_TOO_SMALL',
        409,
        `The ${plan} plan allows ${max} doctors and this hospital has ${doctors}. Deactivate some doctors or choose a larger plan.`,
        { doctors, maxDoctors: max },
      );
    }
  }

  function assertBilled(hospital: Hospital) {
    if (hospital.billingExempt) {
      throw new AppError('BILLING_EXEMPT', 409, 'This hospital is not billed');
    }
  }

  function liveSubscriptionId(hospital: Hospital) {
    if (!hospital.dodoSubscriptionId || !isLive(hospital.dodoSubscriptionStatus)) {
      throw new AppError('NO_SUBSCRIPTION', 409, 'This hospital has no card subscription yet');
    }
    return hospital.dodoSubscriptionId;
  }

  // ---------- applying what Dodo reports ----------

  /** The hospital a Dodo object belongs to: by subscription, our metadata, or the customer. */
  async function findHospital(ref: {
    subscriptionId: string | null;
    metadata: Record<string, unknown>;
    customerId: string | null;
  }) {
    if (ref.subscriptionId) {
      const bySubscription = await prisma.hospital.findUnique({
        where: { dodoSubscriptionId: ref.subscriptionId },
      });
      if (bySubscription) return bySubscription;
    }
    const fromMetadata = uuidSchema.safeParse(ref.metadata.hospital_id);
    if (fromMetadata.success) {
      const byMetadata = await prisma.hospital.findUnique({ where: { id: fromMetadata.data } });
      if (byMetadata) return byMetadata;
    }
    if (ref.customerId) {
      return prisma.hospital.findUnique({ where: { dodoCustomerId: ref.customerId } });
    }
    return null;
  }

  /**
   * Mirrors a subscription onto its hospital. `at` is when the state was true (the event's
   * timestamp, or now for an API read); anything older than what is stored is ignored, since
   * Dodo may deliver events out of order. Safe to call any number of times with the same input.
   */
  async function applySubscription(sub: ProviderSubscription, at: Date) {
    const found = await findHospital({
      subscriptionId: sub.id,
      metadata: sub.metadata,
      customerId: sub.customerId,
    });
    if (!found) {
      logger.warn({ subscriptionId: sub.id }, 'dodo subscription for an unknown hospital');
      return;
    }

    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM hospitals WHERE id = ${found.id}::uuid FOR UPDATE`;
      const before = await tx.hospital.findUniqueOrThrow({ where: { id: found.id } });
      const same = before.dodoSubscriptionId === sub.id;
      if (!same && before.dodoSubscriptionId && isLive(before.dodoSubscriptionStatus)) {
        return { kind: 'duplicate' as const, hospital: before };
      }
      if (same && before.dodoSyncedAt && before.dodoSyncedAt > at) {
        return { kind: 'stale' as const };
      }
      const plan = gateway.planFor(sub.productId);
      const extends_ =
        sub.status === 'active' && (!before.paidUntil || sub.nextBillingAt > before.paidUntil);
      const after = await tx.hospital.update({
        where: { id: before.id },
        data: {
          dodoSubscriptionId: sub.id,
          dodoSubscriptionStatus: sub.status,
          dodoCancelAtPeriodEnd: sub.cancelAtPeriodEnd,
          dodoNextBillingAt: sub.nextBillingAt,
          dodoSyncedAt: at,
          ...(!before.dodoCustomerId && { dodoCustomerId: sub.customerId }),
          ...(plan && { plan }),
          // Never shortened: a manual payment or an earlier period keeps its days.
          ...(extends_ && { paidUntil: sub.nextBillingAt }),
        },
      });
      return { kind: 'applied' as const, before, after, plan };
    });

    if (outcome.kind === 'stale') return;
    if (outcome.kind === 'duplicate') {
      // Two checkouts finished for one hospital. Keep the first; a super admin refunds the other.
      logger.error(
        {
          hospitalId: outcome.hospital.id,
          kept: outcome.hospital.dodoSubscriptionId,
          extra: sub.id,
        },
        'second dodo subscription for a hospital',
      );
      await audit.record({
        action: 'billing.duplicate_subscription',
        actorType: 'SYSTEM',
        hospitalId: outcome.hospital.id,
        entityType: 'hospital',
        entityId: outcome.hospital.id,
        metadata: { kept: outcome.hospital.dodoSubscriptionId, extra: sub.id, status: sub.status },
      });
      return;
    }
    const { before, after } = outcome;
    if (!outcome.plan) {
      logger.warn({ productId: sub.productId }, 'dodo subscription for a product we do not sell');
    }
    if (
      before.dodoSubscriptionId !== after.dodoSubscriptionId ||
      before.dodoSubscriptionStatus !== after.dodoSubscriptionStatus ||
      before.plan !== after.plan ||
      before.dodoCancelAtPeriodEnd !== after.dodoCancelAtPeriodEnd
    ) {
      await audit.record({
        action: `billing.subscription_${sub.status}`,
        actorType: 'SYSTEM',
        hospitalId: after.id,
        entityType: 'hospital',
        entityId: after.id,
        metadata: {
          subscriptionId: sub.id,
          plan: after.plan,
          cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
          nextBillingAt: sub.nextBillingAt.toISOString(),
        },
      });
    }
  }

  /**
   * What a charge is recorded as: USD, the plans' currency. A card that paid in another currency
   * (Dodo's adaptive pricing) is recorded at Dodo's USD settlement, when Dodo reports one.
   */
  function recordedAmount(p: ProviderPayment) {
    if (p.currency === BILLING_CURRENCY) return { amount: p.totalAmount, currency: p.currency };
    if (p.settlementCurrency === BILLING_CURRENCY && p.settlementAmount !== null) {
      return { amount: p.settlementAmount, currency: p.settlementCurrency };
    }
    logger.warn({ paymentId: p.id, currency: p.currency }, 'dodo charge not in USD');
    return { amount: p.totalAmount, currency: p.currency };
  }

  /**
   * Records a charge once per Dodo payment id. A success is final (a late `failed` for the same
   * id does not undo it) and extends `paidUntil` to the end of the period it paid for, so
   * either this or the subscription event alone is enough.
   */
  async function applyPayment(p: ProviderPayment) {
    if (p.totalAmount === 0 && !p.servicePeriod) return; // the $0 card check before a trial
    const found = await findHospital(p);
    if (!found) {
      logger.warn({ paymentId: p.id }, 'dodo payment for an unknown hospital');
      return;
    }
    const now = clock();
    const metadataPlan = planSchema.safeParse(p.metadata.plan);

    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM hospitals WHERE id = ${found.id}::uuid FOR UPDATE`;
      const hospital = await tx.hospital.findUniqueOrThrow({ where: { id: found.id } });
      const existing = await tx.payment.findUnique({ where: { providerRef: p.id } });
      if (existing?.status === 'SUCCEEDED') return null;
      if (existing && existing.status === 'FAILED' && p.status !== 'succeeded') return null;

      const status =
        p.status === 'succeeded' ? 'SUCCEEDED' : p.status === 'failed' ? 'FAILED' : 'PENDING';
      const data = {
        status,
        ...recordedAmount(p),
        network: p.cardNetwork,
        cardLast4: p.cardLast4,
        failureReason: p.failureReason,
        ...(status !== 'PENDING' && { processedAt: now }),
        ...(status === 'SUCCEEDED' &&
          p.servicePeriod && {
            periodStart: p.servicePeriod.startsAt,
            periodEnd: p.servicePeriod.endsAt,
          }),
      } as const;
      const payment = existing
        ? await tx.payment.update({ where: { id: existing.id }, data })
        : await tx.payment.create({
            data: {
              ...data,
              hospitalId: hospital.id,
              plan: metadataPlan.success ? metadataPlan.data : hospital.plan,
              months: 1,
              method: 'DODO',
              providerRef: p.id,
            },
          });
      const ends = status === 'SUCCEEDED' ? p.servicePeriod?.endsAt : undefined;
      const updated =
        ends && (!hospital.paidUntil || ends > hospital.paidUntil)
          ? await tx.hospital.update({ where: { id: hospital.id }, data: { paidUntil: ends } })
          : hospital;
      return { payment, hospital: updated };
    });
    if (!outcome || outcome.payment.status === 'PENDING') return;

    const { payment, hospital } = outcome;
    await audit.record({
      action:
        payment.status === 'SUCCEEDED' ? 'billing.payment_succeeded' : 'billing.payment_failed',
      actorType: 'SYSTEM',
      hospitalId: hospital.id,
      entityType: 'payment',
      entityId: payment.id,
      metadata: {
        plan: payment.plan,
        amount: payment.amount,
        currency: payment.currency,
        providerRef: p.id,
        ...(payment.failureReason && { reason: payment.failureReason }),
      },
    });
    if (payment.status === 'SUCCEEDED') await sendReceipt(hospital, payment);
  }

  /** Applies a verified Dodo event. Throws only on our own failures (Dodo then retries). */
  async function handleEvent(event: ProviderEvent) {
    if (event.kind === 'subscription') {
      await applySubscription(event.subscription, event.timestamp);
    } else if (event.kind === 'payment') {
      await applyPayment(event.payment);
    } else {
      logger.info({ type: event.type }, 'dodo event ignored');
    }
  }
  // The development fake reports its own events instead of sending webhooks.
  gateway.onEvent?.(handleEvent);

  /** Reads the subscription from Dodo and mirrors it (after our own changes, and the sweep). */
  async function syncFromProvider(subscriptionId: string) {
    const now = clock();
    await applySubscription(await gateway.getSubscription(subscriptionId), now);
  }

  async function platformRow(hospital: Hospital): Promise<PlatformHospitalDto> {
    const [subscription, admins, lastPayment] = await Promise.all([
      subscriptionOf(hospital),
      adminsOf(hospital.id),
      prisma.payment.findFirst({
        where: { hospitalId: hospital.id },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return {
      id: hospital.id,
      slug: hospital.slug,
      name: hospital.name,
      isActive: hospital.isActive,
      published: hospital.publishedAt !== null,
      createdAt: hospital.createdAt.toISOString(),
      subscription,
      admins: admins.map((a) => ({ fullName: a.fullName, email: a.email })),
      lastPayment: lastPayment ? toPaymentDto(lastPayment) : null,
    };
  }

  const access: AssistantAccess = {
    async check(hospitalId, channel, conversation) {
      const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId } });
      if (!hospital) return { allowed: false, reason: 'PAUSED' };
      const now = clock();
      if (!servicesOn(subscriptionTimes(hospital, now).state)) {
        return { allowed: false, reason: 'PAUSED' };
      }
      if (!planIncludes(hospital.plan, channel))
        return { allowed: false, reason: 'CHANNEL_NOT_IN_PLAN' };
      const limit = PLANS[hospital.plan].monthlyConversations;
      const start = monthStart(hospital.timezone, now);
      if (conversation) {
        // Conversations from an earlier month were counted then.
        if (conversation.createdAt < start) return { allowed: true };
        const rank = await countConversations(hospitalId, start, conversation.createdAt);
        return rank <= limit ? { allowed: true } : { allowed: false, reason: 'MONTHLY_LIMIT' };
      }
      return (await countConversations(hospitalId, start)) < limit
        ? { allowed: true }
        : { allowed: false, reason: 'MONTHLY_LIMIT' };
    },
  };

  async function overview(ctx: TenantContext): Promise<BillingOverviewDto> {
    const hospital = await hospitalOrThrow(ctx.hospitalId);
    const isAdmin = ctx.role === 'HOSPITAL_ADMIN' || ctx.role === 'SUPER_ADMIN';
    const payments = isAdmin
      ? await prisma.payment.findMany({
          where: { hospitalId: hospital.id },
          orderBy: { createdAt: 'desc' },
          take: 20,
        })
      : null;
    return {
      subscription: await subscriptionOf(hospital),
      payments: payments?.map(toPaymentDto) ?? null,
    };
  }

  /** Runs a provider call; its failures become a 502 the admin can retry. */
  async function provider<T>(what: string, hospitalId: string, run: () => Promise<T>) {
    try {
      return await run();
    } catch (error) {
      logger.warn({ err: error, hospitalId }, `dodo ${what} failed`);
      throw providerError();
    }
  }

  return {
    access,
    overview,

    /** Patients booking online themselves (web pages; the assistant has its own check). */
    async assertOnlineBooking(hospitalId: string) {
      const hospital = await hospitalOrThrow(hospitalId);
      if (!servicesOn(subscriptionTimes(hospital, clock()).state)) {
        throw new AppError(
          'BOOKING_PAUSED',
          403,
          'Online booking is not available for this hospital right now. Please call the hospital.',
        );
      }
    },

    /** Before a doctor account is added or reactivated. */
    async assertDoctorPlace(hospitalId: string) {
      const hospital = await hospitalOrThrow(hospitalId);
      const max = PLANS[hospital.plan].maxDoctors;
      if (max !== null && (await countDoctors(hospitalId)) >= max) {
        throw new AppError(
          'PLAN_LIMIT_DOCTORS',
          409,
          `Your plan allows ${max} doctors. Upgrade the plan to add more.`,
          { maxDoctors: max },
        );
      }
    },

    /** Before a WhatsApp number or phone line is connected. */
    async assertChannel(hospitalId: string, channel: PlanChannel) {
      const hospital = await hospitalOrThrow(hospitalId);
      if (!planIncludes(hospital.plan, channel)) {
        throw new AppError(
          'PLAN_FEATURE',
          403,
          `The ${hospital.plan} plan does not include ${channel === 'VOICE' ? 'phone calls' : 'WhatsApp'}.`,
          { channel },
        );
      }
    },

    async subscription(hospitalId: string) {
      return subscriptionOf(await hospitalOrThrow(hospitalId));
    },

    /**
     * Starts a card subscription: a Dodo customer for the hospital (once), then a hosted
     * checkout. What is left of the trial or a paid period becomes Dodo's trial, so the first
     * charge falls when that ends and subscribing early loses nothing.
     */
    async startCheckout(
      ctx: TenantContext,
      input: StartCheckoutInput,
    ): Promise<CheckoutSessionDto> {
      const hospital = await hospitalOrThrow(ctx.hospitalId);
      assertBilled(hospital);
      if (isLive(hospital.dodoSubscriptionStatus)) {
        throw new AppError(
          'SUBSCRIPTION_EXISTS',
          409,
          'This hospital already has a card subscription. Change its plan instead.',
        );
      }
      await assertFits(hospital.id, input.plan);
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: ctx.actorId },
        select: { email: true, locale: true },
      });

      let customerId = hospital.dodoCustomerId;
      if (!customerId) {
        const created = await provider('customer', hospital.id, () =>
          gateway.createCustomer({
            email: user.email,
            name: hospital.name,
            hospitalId: hospital.id,
          }),
        );
        // Two admins at once: the first stored customer wins, the other is left unused.
        await prisma.hospital.updateMany({
          where: { id: hospital.id, dodoCustomerId: null },
          data: { dodoCustomerId: created },
        });
        customerId = (await hospitalOrThrow(hospital.id)).dodoCustomerId!;
      }

      const now = clock();
      const coveredUntil = Math.max(
        hospital.trialEndsAt?.getTime() ?? 0,
        hospital.paidUntil?.getTime() ?? 0,
      );
      const trialDays = Math.min(
        MAX_TRIAL_DAYS,
        Math.max(0, Math.ceil((coveredUntil - now.getTime()) / DAY_MS)),
      );
      const session = await provider('checkout', hospital.id, () =>
        gateway.createCheckout({
          customerId,
          plan: input.plan,
          hospitalId: hospital.id,
          trialDays,
          returnUrl: `${billingLink(user.locale)}?checkout=done`,
        }),
      );
      await audit.record({
        action: 'billing.checkout_started',
        actorType: 'USER',
        actorId: ctx.actorId,
        hospitalId: hospital.id,
        entityType: 'hospital',
        entityId: hospital.id,
        metadata: { plan: input.plan, trialDays, sessionId: session.sessionId },
      });
      return { checkoutUrl: session.checkoutUrl };
    },

    /** Moves the live subscription to another plan, prorated now (Dodo charges the card). */
    async changePlan(ctx: TenantContext, input: ChangePlanInput): Promise<BillingOverviewDto> {
      const hospital = await hospitalOrThrow(ctx.hospitalId);
      assertBilled(hospital);
      const subscriptionId = liveSubscriptionId(hospital);
      if (input.plan !== hospital.plan) {
        await assertFits(hospital.id, input.plan);
        try {
          await gateway.changePlan(subscriptionId, input.plan);
        } catch (error) {
          logger.warn({ err: error, hospitalId: hospital.id }, 'dodo plan change failed');
          throw new AppError(
            'PLAN_CHANGE_FAILED',
            402,
            'The plan could not be changed: the card was declined or the payment service refused. Nothing changed.',
          );
        }
        await audit.record({
          action: 'billing.plan_change_requested',
          actorType: 'USER',
          actorId: ctx.actorId,
          hospitalId: hospital.id,
          entityType: 'hospital',
          entityId: hospital.id,
          metadata: { from: hospital.plan, to: input.plan },
        });
        await provider('sync', hospital.id, () => syncFromProvider(subscriptionId));
      }
      return overview(ctx);
    },

    /** Cancels at the end of the paid period (access runs until then), or undoes that. */
    async updateCardSubscription(
      ctx: TenantContext,
      input: UpdateCardSubscriptionInput,
    ): Promise<BillingOverviewDto> {
      const hospital = await hospitalOrThrow(ctx.hospitalId);
      const subscriptionId = liveSubscriptionId(hospital);
      await provider('update', hospital.id, async () => {
        await gateway.setCancelAtPeriodEnd(subscriptionId, input.cancelAtPeriodEnd);
        await syncFromProvider(subscriptionId);
      });
      await audit.record({
        action: input.cancelAtPeriodEnd ? 'billing.cancel_requested' : 'billing.cancel_withdrawn',
        actorType: 'USER',
        actorId: ctx.actorId,
        hospitalId: hospital.id,
        entityType: 'hospital',
        entityId: hospital.id,
      });
      return overview(ctx);
    },

    /** A link to Dodo's customer portal: change the card, download invoices. */
    async portal(ctx: TenantContext): Promise<BillingPortalDto> {
      const hospital = await hospitalOrThrow(ctx.hospitalId);
      if (!hospital.dodoCustomerId) {
        throw new AppError('NO_SUBSCRIPTION', 409, 'This hospital has no card subscription yet');
      }
      const customerId = hospital.dodoCustomerId;
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: ctx.actorId },
        select: { locale: true },
      });
      const url = await provider('portal', hospital.id, () =>
        gateway.customerPortalUrl(customerId, billingLink(user.locale)),
      );
      return { url };
    },

    /**
     * A verified Dodo webhook. Deliveries are de-duplicated by `webhook-id` (Dodo retries up to
     * 8 times); the id is stored only after the event was applied, so a failure is retried.
     */
    async processWebhook(event: ProviderEvent) {
      const seen = await prisma.billingWebhookEvent.findUnique({ where: { id: event.id } });
      if (seen) return { duplicate: true };
      await handleEvent(event);
      try {
        await prisma.billingWebhookEvent.create({ data: { id: event.id, type: event.type } });
      } catch (error) {
        // A concurrent delivery of the same event finished first; applying is idempotent.
        if (!isUniqueViolation(error)) throw error;
      }
      return { duplicate: false };
    },

    /**
     * Background, in case webhooks were lost: re-reads live subscriptions from Dodo once a day,
     * and hourly around their billing date (when renewals happen).
     */
    async reconcileSubscriptions() {
      const now = clock().getTime();
      const hospitals = await prisma.hospital.findMany({
        where: {
          dodoSubscriptionId: { not: null },
          dodoSubscriptionStatus: { in: [...LIVE_CARD_SUBSCRIPTION_STATUSES] },
          OR: [
            { dodoSyncedAt: null },
            { dodoSyncedAt: { lt: new Date(now - DAY_MS) } },
            {
              dodoNextBillingAt: { lt: new Date(now + HOUR_MS) },
              dodoSyncedAt: { lt: new Date(now - HOUR_MS) },
            },
          ],
        },
        select: { id: true, dodoSubscriptionId: true },
        take: 50,
      });
      let failed = 0;
      for (const h of hospitals) {
        try {
          await syncFromProvider(h.dodoSubscriptionId!);
        } catch (error) {
          failed += 1;
          logger.warn({ err: error, hospitalId: h.id }, 'dodo subscription sync failed');
        }
      }
      return { checked: hospitals.length, failed };
    },

    /** Daily: warns admins before the period ends, when it ended, and when the assistant paused. */
    async sendNotices() {
      const now = clock();
      const hospitals = await prisma.hospital.findMany({
        where: { billingExempt: false, isActive: true },
      });
      let sent = 0;
      for (const hospital of hospitals) {
        const { state, periodEnd, pausesAt } = subscriptionTimes(hospital, now);
        if (!periodEnd || !pausesAt) continue;
        // A card subscription renews by itself: no "ends soon" unless it is being cancelled.
        const renews =
          hospital.dodoSubscriptionStatus === 'active' && !hospital.dodoCancelAtPeriodEnd;
        const kind =
          state === 'PAUSED'
            ? // Not for sign-ups abandoned long ago.
              now.getTime() - pausesAt.getTime() < 30 * DAY_MS
              ? 'PAUSED'
              : null
            : state === 'GRACE'
              ? 'GRACE'
              : !renews && periodEnd.getTime() - now.getTime() <= ENDING_SOON_DAYS * DAY_MS
                ? 'ENDING_SOON'
                : null;
        if (!kind) continue;
        try {
          await prisma.billingNotice.create({ data: { hospitalId: hospital.id, kind, periodEnd } });
        } catch (error) {
          if (isUniqueViolation(error)) continue; // already sent for this period
          throw error;
        }
        await emailAdmins(hospital, (t, locale) => {
          const link = billingLink(locale);
          if (kind === 'ENDING_SOON') {
            return {
              subject: t.endingSoonSubject(hospital.name),
              text: t.endingSoonText(
                hospital.name,
                formatDate(periodEnd, locale, hospital.timezone),
                link,
              ),
            };
          }
          if (kind === 'GRACE') {
            return {
              subject: t.graceSubject(hospital.name),
              text: t.graceText(
                hospital.name,
                formatDate(pausesAt, locale, hospital.timezone),
                link,
              ),
            };
          }
          return {
            subject: t.pausedSubject(hospital.name),
            text: t.pausedText(hospital.name, link),
          };
        });
        sent += 1;
      }
      return { sent };
    },

    // ---------- platform console (super admin) ----------

    async platformOverview(): Promise<PlatformOverviewDto> {
      const now = clock();
      const hospitals = await prisma.hospital.findMany({ orderBy: { createdAt: 'desc' } });
      const rows = await Promise.all(hospitals.map(platformRow));
      const byState = Object.fromEntries(
        (['EXEMPT', 'TRIAL', 'ACTIVE', 'GRACE', 'PAUSED'] as SubscriptionState[]).map((s) => [
          s,
          0,
        ]),
      ) as Record<SubscriptionState, number>;
      let monthlyRecurringCents = 0;
      for (const row of rows) {
        byState[row.subscription.state] += 1;
        const paying =
          row.subscription.paidUntil !== null &&
          (row.subscription.state === 'ACTIVE' || row.subscription.state === 'GRACE');
        if (paying) monthlyRecurringCents += PLANS[row.subscription.plan].monthlyPriceCents;
      }
      const collected = await prisma.payment.aggregate({
        where: {
          status: 'SUCCEEDED',
          currency: BILLING_CURRENCY,
          processedAt: { gte: new Date(now.getTime() - 30 * DAY_MS) },
        },
        _sum: { amount: true },
      });
      return {
        hospitals: rows,
        totals: {
          byState,
          monthlyRecurringCents,
          collectedLast30DaysCents: collected._sum.amount ?? 0,
        },
      };
    },

    async platformHospital(hospitalId: string): Promise<PlatformHospitalDetailDto> {
      const hospital = await hospitalOrThrow(hospitalId);
      const payments = await prisma.payment.findMany({
        where: { hospitalId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return { hospital: await platformRow(hospital), payments: payments.map(toPaymentDto) };
    },

    async updateSubscription(actorId: string, hospitalId: string, input: UpdateSubscriptionInput) {
      await hospitalOrThrow(hospitalId);
      if (input.plan) await assertFits(hospitalId, input.plan);
      await prisma.hospital.update({
        where: { id: hospitalId },
        data: {
          ...(input.plan && { plan: input.plan }),
          ...(input.billingExempt !== undefined && { billingExempt: input.billingExempt }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
          ...(input.trialEndsAt !== undefined && {
            trialEndsAt: input.trialEndsAt ? new Date(input.trialEndsAt) : null,
          }),
          ...(input.paidUntil !== undefined && {
            paidUntil: input.paidUntil ? new Date(input.paidUntil) : null,
          }),
        },
      });
      // Suspension needs nothing else: sign-in, refresh, tenant access, public pages and the
      // channels all check `isActive`. A card subscription is not touched: Dodo stays the source
      // of truth for it, and its next event overwrites a hand-set plan.
      await audit.record({
        action:
          input.isActive === false
            ? 'platform.hospital_suspended'
            : 'platform.subscription_updated',
        actorType: 'USER',
        actorId,
        hospitalId,
        entityType: 'hospital',
        entityId: hospitalId,
        metadata: { fields: Object.keys(input) },
      });
      return this.platformHospital(hospitalId);
    },

    /**
     * Money received outside the card subscription (bank transfer, cash). Extends the period from
     * whichever is later: now, the paid period, or the trial (paying early loses nothing).
     */
    async recordManualPayment(actorId: string, hospitalId: string, input: ManualPaymentInput) {
      await hospitalOrThrow(hospitalId);
      await assertFits(hospitalId, input.plan);
      const now = clock();
      const applied = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM hospitals WHERE id = ${hospitalId}::uuid FOR UPDATE`;
        const hospital = await tx.hospital.findUniqueOrThrow({ where: { id: hospitalId } });
        const start = new Date(
          Math.max(
            now.getTime(),
            hospital.paidUntil?.getTime() ?? 0,
            hospital.billingExempt ? 0 : (hospital.trialEndsAt?.getTime() ?? 0),
          ),
        );
        const end = addMonths(start, input.months);
        const payment = await tx.payment.create({
          data: {
            hospitalId,
            plan: input.plan,
            months: input.months,
            amount: input.amountCents,
            currency: BILLING_CURRENCY,
            method: 'MANUAL',
            status: 'SUCCEEDED',
            note: input.note,
            createdByUserId: actorId,
            periodStart: start,
            periodEnd: end,
            processedAt: now,
          },
        });
        const updated = await tx.hospital.update({
          where: { id: hospitalId },
          data: { plan: input.plan, paidUntil: end },
        });
        return { payment, hospital: updated };
      });
      await audit.record({
        action: 'platform.payment_recorded',
        actorType: 'USER',
        actorId,
        hospitalId,
        entityType: 'payment',
        entityId: applied.payment.id,
        metadata: {
          plan: input.plan,
          months: input.months,
          amount: input.amountCents,
          currency: BILLING_CURRENCY,
        },
      });
      await sendReceipt(applied.hospital, applied.payment);
      return this.platformHospital(hospitalId);
    },
  };
}

export type BillingService = ReturnType<typeof createBillingService>;

/** For channel code: the conversation channel as a plan channel. */
export const planChannelOf = (channel: ConversationChannel): PlanChannel => channel;
