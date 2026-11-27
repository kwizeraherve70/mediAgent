/**
 * Subscription plans (Phase 12). Prices are placeholders in Rwandan francs until the business
 * confirms them ([Prices to confirm]). `null` = no limit.
 */
export const PLAN_TIERS = ['STARTER', 'STANDARD', 'PRO'] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

/** Patient channels a plan includes (reception booking and email are always included). */
export type PlanChannel = 'WEB' | 'WHATSAPP' | 'VOICE';

export interface PlanDefinition {
  monthlyPriceRwf: number;
  /** Doctors with an active account. */
  maxDoctors: number | null;
  /** Assistant conversations started per calendar month (hospital time), all channels. */
  monthlyConversations: number;
  channels: readonly PlanChannel[];
}

export const PLANS: Record<PlanTier, PlanDefinition> = {
  STARTER: {
    monthlyPriceRwf: 30_000,
    maxDoctors: 5,
    monthlyConversations: 500,
    channels: ['WEB'],
  },
  STANDARD: {
    monthlyPriceRwf: 90_000,
    maxDoctors: 20,
    monthlyConversations: 2_000,
    channels: ['WEB', 'WHATSAPP'],
  },
  PRO: {
    monthlyPriceRwf: 250_000,
    maxDoctors: null,
    monthlyConversations: 10_000,
    channels: ['WEB', 'WHATSAPP', 'VOICE'],
  },
};

/** New self-serve hospitals start with a free trial of this plan. */
export const TRIAL_PLAN: PlanTier = 'STANDARD';
export const TRIAL_DAYS = 30;
/** After the paid period (or trial) ends, everything keeps working this long, with warnings. */
export const GRACE_DAYS = 7;
/** Admins are warned this many days before the period ends. */
export const ENDING_SOON_DAYS = 7;
/**
 * Dodo Payments subscription statuses (the provider's words). "Live" ones belong to a hospital
 * that is subscribed: it changes plan or card instead of starting a second subscription.
 */
export const CARD_SUBSCRIPTION_STATUSES = [
  'pending',
  'active',
  'on_hold',
  'past_due',
  'paused',
  'cancelled',
  'failed',
  'expired',
] as const;
export type CardSubscriptionStatus = (typeof CARD_SUBSCRIPTION_STATUSES)[number];
export const LIVE_CARD_SUBSCRIPTION_STATUSES: readonly CardSubscriptionStatus[] = [
  'active',
  'on_hold',
  'past_due',
  'paused',
];

/**
 * - TRIAL / ACTIVE: everything on.
 * - GRACE: the period ended less than GRACE_DAYS ago; everything on, with warnings.
 * - PAUSED: the assistant (every channel) and online booking are off; staff keep full access.
 * - EXEMPT: no billing (pilot or seed hospitals, set by a super admin).
 */
export const SUBSCRIPTION_STATES = ['EXEMPT', 'TRIAL', 'ACTIVE', 'GRACE', 'PAUSED'] as const;
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[number];

export const planPrice = (plan: PlanTier, months: number) => PLANS[plan].monthlyPriceRwf * months;
