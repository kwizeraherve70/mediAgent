import type {
  ConversationChannel,
  HospitalModel as Hospital,
  PaymentModel as Payment,
  PrismaClient,
} from '@mediagent/db';
import {
  ENDING_SOON_DAYS,
  PLANS,
  planPrice,
  type BillingOverviewDto,
  type CreatePaymentInput,
  type ManualPaymentInput,
  type PaymentDto,
  type PlanChannel,
  type PlatformHospitalDetailDto,
  type PlatformHospitalDto,
  type PlatformOverviewDto,
  type SubscriptionDto,
  type SubscriptionState,
  type UpdateSubscriptionInput,
  createPaymentSchema,
} from '@mediagent/shared';

import type { Mailer } from '@/infra/messaging';
import { normaliseStatus, type PaymentGateway, type TransactionResult } from '@/infra/payments';
import type { Clock } from '@/lib/clock';
import { isUniqueViolation, postgresCode } from '@/lib/db-errors';
import { AppError } from '@/lib/errors';
import type { Logger } from '@/lib/logger';
import { localToUtc, utcToLocalDate } from '@/lib/time';
import type { AuditLogger } from '@/modules/audit/service';
import type { TenantContext } from '@/types/auth';

import { addMonths, planIncludes, servicesOn, subscriptionTimes } from './access';
import { billingTemplates } from './templates';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** Mobile-money prompts time out on the phone after a few minutes; give up on ours after this. */
const PENDING_EXPIRES_MS = 30 * MINUTE_MS;
/** The sweep asks the provider about a pending payment once it is this old (webhooks may be lost). */
const SWEEP_AFTER_MS = MINUTE_MS;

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

const maskPhone = (phone: string | null) =>
  phone ? `${phone.slice(0, 3)}•••${phone.slice(-4)}` : null;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function toPaymentDto(p: Payment): PaymentDto {
  return {
    id: p.id,
    plan: p.plan,
    months: p.months,
    amountRwf: p.amountRwf,
    method: p.method,
    status: p.status,
    phone: maskPhone(p.phone),
    network: p.network,
    failureReason: p.failureReason,
    note: p.note,
    periodStart: iso(p.periodStart),
    periodEnd: iso(p.periodEnd),
    createdAt: p.createdAt.toISOString(),
    processedAt: iso(p.processedAt),
  };
}

const notFound = () => new AppError('HOSPITAL_NOT_FOUND', 404, 'Hospital not found');

/**
 * Plans, limits and payments (Phase 12). Mobile-money payments go through the PaymentGateway
 * (Paypack); the result arrives by webhook, by the payer's page asking, or by the sweep —
 * whichever comes first applies it, exactly once.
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
    return {
      plan: hospital.plan,
      state: times.state,
      billingExempt: hospital.billingExempt,
      trialEndsAt: iso(hospital.trialEndsAt),
      paidUntil: iso(hospital.paidUntil),
      periodEnd: iso(times.periodEnd),
      pausesAt: iso(times.pausesAt),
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
  const formatRwf = (amount: number) => `${new Intl.NumberFormat('en-US').format(amount)} RWF`;

  /**
   * Applies a provider result to the payment exactly once. A success extends the subscription
   * from whichever is later: now, the paid period, or the trial (paying early loses nothing).
   * A success after EXPIRED still applies: the money was taken.
   */
  async function settle(
    paymentId: string,
    result: Pick<TransactionResult, 'status' | 'provider' | 'fee'>,
  ) {
    const now = clock();
    if (result.status === 'pending') return null;
    if (result.status === 'failed') {
      const { count } = await prisma.payment.updateMany({
        where: { id: paymentId, status: 'PENDING' },
        data: {
          status: 'FAILED',
          failureReason: 'declined',
          processedAt: now,
          network: result.provider,
        },
      });
      if (count > 0) {
        const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        await audit.record({
          action: 'billing.payment_failed',
          actorType: 'SYSTEM',
          hospitalId: p.hospitalId,
          entityType: 'payment',
          entityId: p.id,
        });
      }
      return null;
    }

    const applied = await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment || (payment.status !== 'PENDING' && payment.status !== 'EXPIRED')) return null;
      // One payment at a time extends a hospital's period.
      await tx.$queryRaw`SELECT id FROM hospitals WHERE id = ${payment.hospitalId}::uuid FOR UPDATE`;
      const hospital = await tx.hospital.findUniqueOrThrow({ where: { id: payment.hospitalId } });
      const start = new Date(
        Math.max(
          now.getTime(),
          hospital.paidUntil?.getTime() ?? 0,
          hospital.billingExempt ? 0 : (hospital.trialEndsAt?.getTime() ?? 0),
        ),
      );
      const end = addMonths(start, payment.months);
      const { count } = await tx.payment.updateMany({
        where: { id: payment.id, status: { in: ['PENDING', 'EXPIRED'] } },
        data: {
          status: 'SUCCEEDED',
          processedAt: now,
          periodStart: start,
          periodEnd: end,
          failureReason: null,
          ...(result.provider && { network: result.provider }),
          ...(result.fee !== null && { feeRwf: Math.round(result.fee) }),
        },
      });
      if (count === 0) return null;
      const updated = await tx.hospital.update({
        where: { id: hospital.id },
        data: { plan: payment.plan, paidUntil: end },
      });
      return { payment, hospital: updated, end };
    });
    if (!applied) return null;

    await audit.record({
      action: 'billing.payment_succeeded',
      actorType: 'SYSTEM',
      hospitalId: applied.hospital.id,
      entityType: 'payment',
      entityId: applied.payment.id,
      metadata: {
        plan: applied.payment.plan,
        months: applied.payment.months,
        amountRwf: applied.payment.amountRwf,
      },
    });
    const h = applied.hospital;
    await emailAdmins(h, (t, locale) => ({
      subject: t.receiptSubject(h.name),
      text: t.receiptText(
        h.name,
        formatRwf(applied.payment.amountRwf),
        applied.payment.plan,
        formatDate(applied.end, locale, h.timezone),
      ),
    }));
    return applied;
  }

  /** Asks the provider about a pending payment and applies the answer. Never throws. */
  async function refresh(payment: Payment) {
    if (payment.status !== 'PENDING' || !payment.providerRef) return;
    try {
      const result = await gateway.find(payment.providerRef);
      if (result) await settle(payment.id, result);
    } catch (error) {
      logger.warn({ err: error, paymentId: payment.id }, 'payment status check failed');
    }
  }

  /** Throws when the plan has fewer doctor places than the hospital uses. */
  async function assertFits(hospitalId: string, plan: keyof typeof PLANS) {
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

  return {
    access,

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

    async overview(ctx: TenantContext): Promise<BillingOverviewDto> {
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
    },

    async startPayment(ctx: TenantContext, raw: CreatePaymentInput): Promise<PaymentDto> {
      const input = createPaymentSchema.parse(raw);
      const hospital = await hospitalOrThrow(ctx.hospitalId);
      if (hospital.billingExempt) {
        throw new AppError('BILLING_EXEMPT', 409, 'This hospital is not billed');
      }
      await assertFits(hospital.id, input.plan);

      let payment: Payment;
      try {
        payment = await prisma.payment.create({
          data: {
            hospitalId: hospital.id,
            plan: input.plan,
            months: input.months,
            amountRwf: planPrice(input.plan, input.months),
            method: 'PAYPACK',
            phone: input.phone,
            createdByUserId: ctx.actorId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error) || postgresCode(error) === '23505') {
          throw new AppError(
            'PAYMENT_PENDING',
            409,
            'A payment is already waiting for approval on a phone. Approve or cancel it first.',
          );
        }
        throw error;
      }

      try {
        const result = await gateway.cashin({
          amount: payment.amountRwf,
          phone: input.phone,
          // Paypack keys are at most 32 characters: the payment id without dashes.
          idempotencyKey: payment.id.replace(/-/g, ''),
        });
        payment = await prisma.payment.update({
          where: { id: payment.id },
          data: { providerRef: result.ref },
        });
        if (result.status !== 'pending')
          await settle(payment.id, { ...result, provider: null, fee: null });
      } catch (error) {
        logger.warn({ err: error, paymentId: payment.id }, 'mobile money request failed');
        await prisma.payment.update({
          where: { id: payment.id },
          data: { status: 'FAILED', failureReason: 'provider_error', processedAt: clock() },
        });
        throw new AppError(
          'PAYMENT_PROVIDER_ERROR',
          502,
          'The mobile money service did not accept the request. Please try again in a moment.',
        );
      }
      await audit.record({
        action: 'billing.payment_requested',
        actorType: 'USER',
        actorId: ctx.actorId,
        hospitalId: hospital.id,
        entityType: 'payment',
        entityId: payment.id,
        metadata: { plan: payment.plan, months: payment.months, amountRwf: payment.amountRwf },
      });
      return toPaymentDto(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } }));
    },

    /** The payer's page polls this; a pending payment is checked with the provider each time. */
    async getPayment(ctx: TenantContext, paymentId: string): Promise<PaymentDto> {
      const payment = await prisma.payment.findFirst({
        where: { id: paymentId, hospitalId: ctx.hospitalId },
      });
      if (!payment) throw new AppError('PAYMENT_NOT_FOUND', 404, 'Payment not found');
      await refresh(payment);
      return toPaymentDto(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } }));
    },

    /** A verified Paypack webhook (`transaction:processed`). */
    async providerEvent(event: {
      ref: string;
      status: unknown;
      provider?: unknown;
      fee?: unknown;
    }) {
      const payment = await prisma.payment.findUnique({ where: { providerRef: event.ref } });
      if (!payment) {
        logger.info({ ref: event.ref }, 'paypack event for an unknown payment');
        return;
      }
      await settle(payment.id, {
        status: normaliseStatus(event.status),
        provider: typeof event.provider === 'string' ? event.provider : null,
        fee: typeof event.fee === 'number' ? event.fee : null,
      });
    },

    /** Background: re-checks pending payments, expires abandoned ones. */
    async sweepPayments() {
      const now = clock().getTime();
      const pending = await prisma.payment.findMany({
        where: { status: 'PENDING', createdAt: { lt: new Date(now - SWEEP_AFTER_MS) } },
        take: 100,
      });
      let expired = 0;
      for (const payment of pending) {
        await refresh(payment);
        if (now - payment.createdAt.getTime() > PENDING_EXPIRES_MS) {
          const { count } = await prisma.payment.updateMany({
            where: { id: payment.id, status: 'PENDING' },
            data: {
              status: 'EXPIRED',
              failureReason: payment.providerRef ? 'no_answer' : 'provider_error',
              processedAt: new Date(now),
            },
          });
          expired += count;
        }
      }
      return { checked: pending.length, expired };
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
        const kind =
          state === 'PAUSED'
            ? // Not for sign-ups abandoned long ago.
              now.getTime() - pausesAt.getTime() < 30 * DAY_MS
              ? 'PAUSED'
              : null
            : state === 'GRACE'
              ? 'GRACE'
              : periodEnd.getTime() - now.getTime() <= ENDING_SOON_DAYS * DAY_MS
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
      let monthlyRecurringRwf = 0;
      for (const row of rows) {
        byState[row.subscription.state] += 1;
        const paying =
          row.subscription.paidUntil !== null &&
          (row.subscription.state === 'ACTIVE' || row.subscription.state === 'GRACE');
        if (paying) monthlyRecurringRwf += PLANS[row.subscription.plan].monthlyPriceRwf;
      }
      const collected = await prisma.payment.aggregate({
        where: { status: 'SUCCEEDED', processedAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
        _sum: { amountRwf: true },
      });
      return {
        hospitals: rows,
        totals: {
          byState,
          monthlyRecurringRwf,
          collectedLast30DaysRwf: collected._sum.amountRwf ?? 0,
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
      // channels all check `isActive`.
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

    /** Money received outside mobile money (bank transfer, cash): extends like a payment. */
    async recordManualPayment(actorId: string, hospitalId: string, input: ManualPaymentInput) {
      await hospitalOrThrow(hospitalId);
      await assertFits(hospitalId, input.plan);
      const payment = await prisma.payment.create({
        data: {
          hospitalId,
          plan: input.plan,
          months: input.months,
          amountRwf: input.amountRwf,
          method: 'MANUAL',
          // Created settled-to-be: a manual payment is never "waiting".
          status: 'EXPIRED',
          note: input.note,
          createdByUserId: actorId,
        },
      });
      await settle(payment.id, { status: 'successful', provider: null, fee: null });
      await audit.record({
        action: 'platform.payment_recorded',
        actorType: 'USER',
        actorId,
        hospitalId,
        entityType: 'payment',
        entityId: payment.id,
        metadata: { plan: input.plan, months: input.months, amountRwf: input.amountRwf },
      });
      return this.platformHospital(hospitalId);
    },
  };
}

export type BillingService = ReturnType<typeof createBillingService>;

/** For channel code: the conversation channel as a plan channel. */
export const planChannelOf = (channel: ConversationChannel): PlanChannel => channel;
