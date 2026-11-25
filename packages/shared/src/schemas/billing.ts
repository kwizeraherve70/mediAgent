import { z } from 'zod';

import { BILLING_MONTH_OPTIONS, PLAN_TIERS, SUBSCRIPTION_STATES } from '../constants/plans';

import { emailSchema, hospitalSlugSchema, localeSchema, newPasswordSchema } from './auth';

export const planTierSchema = z.enum(PLAN_TIERS);
export const subscriptionStateSchema = z.enum(SUBSCRIPTION_STATES);

/** Rwandan mobile-money numbers: MTN (078, 079) and Airtel (072, 073), local or +250. */
export const mobileMoneyPhoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .transform((v) =>
    v.startsWith('+250') ? `0${v.slice(4)}` : v.startsWith('250') ? `0${v.slice(3)}` : v,
  )
  .pipe(z.string().regex(/^07[2389]\d{7}$/, 'Enter an MTN or Airtel number, e.g. 078 123 4567'));

export const paymentStatusSchema = z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED']);

export const paymentSchema = z.object({
  id: z.string(),
  plan: planTierSchema,
  months: z.number().int(),
  amountRwf: z.number().int(),
  method: z.enum(['PAYPACK', 'MANUAL']),
  status: paymentStatusSchema,
  /** Masked: 078•••4567. */
  phone: z.string().nullable(),
  network: z.string().nullable(),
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

export const createPaymentSchema = z.object({
  plan: planTierSchema,
  months: z.literal(BILLING_MONTH_OPTIONS),
  phone: mobileMoneyPhoneSchema,
});
export type CreatePaymentInput = z.input<typeof createPaymentSchema>;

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
    /** Monthly price of every paying (ACTIVE or GRACE) hospital's plan. */
    monthlyRecurringRwf: z.number().int(),
    /** Succeeded payments in the last 30 days. */
    collectedLast30DaysRwf: z.number().int(),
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

/** POST /platform/hospitals/:id/payments — money received outside mobile money. */
export const manualPaymentSchema = z.object({
  plan: planTierSchema,
  months: z.number().int().min(1).max(24),
  amountRwf: z.number().int().min(0),
  note: z.string().trim().min(2).max(300),
});
export type ManualPaymentInput = z.infer<typeof manualPaymentSchema>;
