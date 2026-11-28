import { z } from 'zod';

import { CARD_SUBSCRIPTION_STATUSES, PLAN_TIERS, SUBSCRIPTION_STATES } from '../constants/plans';

import { emailSchema, hospitalSlugSchema, localeSchema, newPasswordSchema } from './auth';

export const planTierSchema = z.enum(PLAN_TIERS);
export const subscriptionStateSchema = z.enum(SUBSCRIPTION_STATES);

export const cardSubscriptionStatusSchema = z.enum(CARD_SUBSCRIPTION_STATUSES);

export const paymentStatusSchema = z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED']);

export const paymentSchema = z.object({
  id: z.string(),
  plan: planTierSchema,
  months: z.number().int(),
  /** In the smallest unit of `currency` (cents for USD). */
  amount: z.number().int(),
  currency: z.string(),
  method: z.enum(['DODO', 'MANUAL']),
  status: paymentStatusSchema,
  /** The card that paid, e.g. "VISA •••• 4242". Null for manual payments. */
  card: z.string().nullable(),
  failureReason: z.string().nullable(),
  note: z.string().nullable(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  createdAt: z.string(),
  processedAt: z.string().nullable(),
});
export type PaymentDto = z.infer<typeof paymentSchema>;

export const subscriptionSchema = z.object({
  plan: planTierSchema,
  state: subscriptionStateSchema,
  billingExempt: z.boolean(),
  trialEndsAt: z.string().nullable(),
  paidUntil: z.string().nullable(),
  /** When the current period (trial or paid) ends; null when exempt. */
  periodEnd: z.string().nullable(),
  /** When the assistant pauses if nothing is paid; null when exempt. */
  pausesAt: z.string().nullable(),
  /** The hospital's card subscription with Dodo Payments; null before the first checkout. */
  card: z
    .object({
      status: cardSubscriptionStatusSchema,
      /** Whether it is live: the hospital changes plan or card instead of subscribing again. */
      live: z.boolean(),
      cancelAtPeriodEnd: z.boolean(),
      /** The next charge (or, when cancelling, the end of access). */
      nextBillingAt: z.string().nullable(),
    })
    .nullable(),
  usage: z.object({
    doctors: z.number().int(),
    /** Conversations started this calendar month (hospital time). */
    conversationsThisMonth: z.number().int(),
  }),
});
export type SubscriptionDto = z.infer<typeof subscriptionSchema>;

/** GET /hospitals/:id/billing. Payments are only included for admins. */
export const billingOverviewSchema = z.object({
  subscription: subscriptionSchema,
  payments: z.array(paymentSchema).nullable(),
});
export type BillingOverviewDto = z.infer<typeof billingOverviewSchema>;

/** POST /hospitals/:id/billing/checkout: start a card subscription to this plan. */
export const startCheckoutSchema = z.object({ plan: planTierSchema });
export type StartCheckoutInput = z.infer<typeof startCheckoutSchema>;
export const checkoutSessionSchema = z.object({
  /** Dodo's hosted checkout page; the browser goes there. Single use, valid 24 hours. */
  checkoutUrl: z.string(),
});
export type CheckoutSessionDto = z.infer<typeof checkoutSessionSchema>;

/** POST /hospitals/:id/billing/plan: move the live subscription to another plan (prorated). */
export const changePlanSchema = z.object({ plan: planTierSchema });
export type ChangePlanInput = z.infer<typeof changePlanSchema>;

/** PATCH /hospitals/:id/billing/subscription: cancel at the end of the period, or undo that. */
export const updateCardSubscriptionSchema = z.object({ cancelAtPeriodEnd: z.boolean() });
export type UpdateCardSubscriptionInput = z.infer<typeof updateCardSubscriptionSchema>;

/** POST /hospitals/:id/billing/portal: Dodo's customer portal (card, invoices). */
export const billingPortalSchema = z.object({ url: z.string() });
export type BillingPortalDto = z.infer<typeof billingPortalSchema>;

// ---------- self-serve sign-up ----------

/** Words that can't be a hospital's address (they are app routes or look official). */
export const RESERVED_SLUGS = [
  'admin',
  'api',
  'app',
  'dashboard',
  'h',
  'help',
  'login',
  'mediagent',
  'platform',
  'privacy',
  'signup',
  'support',
  'terms',
  'www',
] as const;

export const signupSchema = z.object({
  hospitalName: z.string().trim().min(2).max(120),
  slug: hospitalSlugSchema
    .pipe(z.string().min(3, 'At least 3 characters').max(40))
    .refine((s) => !(RESERVED_SLUGS as readonly string[]).includes(s), 'This address is reserved'),
  fullName: z.string().trim().min(2).max(120),
  email: emailSchema,
  password: newPasswordSchema,
  locale: localeSchema,
  /** Ticked "I agree to the terms" (draft terms until legal confirms them). */
  acceptTerms: z.literal(true),
});
export type SignupInput = z.input<typeof signupSchema>;

/** GET /hospitals/:id/onboarding: what is left before the hospital can go live. */
export const onboardingSchema = z.object({
  published: z.boolean(),
  steps: z.object({
    emailVerified: z.boolean(),
    profile: z.boolean(),
    hours: z.boolean(),
    departments: z.boolean(),
    doctors: z.boolean(),
    schedules: z.boolean(),
  }),
});
export type OnboardingDto = z.infer<typeof onboardingSchema>;
export type OnboardingStep = keyof OnboardingDto['steps'];

// ---------- platform console (super admin) ----------

export const platformHospitalSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  isActive: z.boolean(),
  published: z.boolean(),
  createdAt: z.string(),
  subscription: subscriptionSchema,
  admins: z.array(z.object({ fullName: z.string(), email: z.string() })),
  lastPayment: paymentSchema.nullable(),
});
export type PlatformHospitalDto = z.infer<typeof platformHospitalSchema>;

export const platformOverviewSchema = z.object({
  hospitals: z.array(platformHospitalSchema),
  totals: z.object({
    byState: z.record(subscriptionStateSchema, z.number().int()),
    /** Monthly price of every paying (ACTIVE or GRACE) hospital's plan, in USD cents. */
    monthlyRecurringCents: z.number().int(),
    /** Succeeded USD payments in the last 30 days, in cents. */
    collectedLast30DaysCents: z.number().int(),
  }),
});
export type PlatformOverviewDto = z.infer<typeof platformOverviewSchema>;

export const platformHospitalDetailSchema = z.object({
  hospital: platformHospitalSchema,
  payments: z.array(paymentSchema),
});
export type PlatformHospitalDetailDto = z.infer<typeof platformHospitalDetailSchema>;

/** PATCH /platform/hospitals/:id — a super admin changes the subscription by hand. */
export const updateSubscriptionSchema = z
  .object({
    plan: planTierSchema,
    billingExempt: z.boolean(),
    /** ISO datetime, or null to clear. */
    trialEndsAt: z.iso.datetime({ offset: true }).nullable(),
    paidUntil: z.iso.datetime({ offset: true }).nullable(),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;

/** POST /platform/hospitals/:id/payments — money received outside the card subscription. */
export const manualPaymentSchema = z.object({
  plan: planTierSchema,
  months: z.number().int().min(1).max(24),
  /** In US dollar cents. */
  amountCents: z.number().int().min(0),
  note: z.string().trim().min(2).max(300),
});
export type ManualPaymentInput = z.infer<typeof manualPaymentSchema>;
