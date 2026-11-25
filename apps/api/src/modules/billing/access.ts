import { GRACE_DAYS, PLANS, type PlanTier, type SubscriptionState } from '@mediagent/shared';

const DAY_MS = 86_400_000;

export interface BillingFields {
  plan: PlanTier;
  billingExempt: boolean;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
}

export interface SubscriptionTimes {
  state: SubscriptionState;
  /** End of the trial or paid period, whichever is later. Null when exempt or never started. */
  periodEnd: Date | null;
  /** periodEnd + GRACE_DAYS. */
  pausesAt: Date | null;
}

/**
 * The subscription state is computed from the dates, never stored, so nothing has to run at
 * midnight for a hospital to move from ACTIVE to GRACE to PAUSED.
 */
export function subscriptionTimes(h: BillingFields, now: Date): SubscriptionTimes {
  if (h.billingExempt) return { state: 'EXEMPT', periodEnd: null, pausesAt: null };
  const ends = [h.trialEndsAt, h.paidUntil].filter((d): d is Date => d !== null);
  if (ends.length === 0) return { state: 'PAUSED', periodEnd: null, pausesAt: null };
  const periodEnd = new Date(Math.max(...ends.map((d) => d.getTime())));
  const pausesAt = new Date(periodEnd.getTime() + GRACE_DAYS * DAY_MS);
  const t = now.getTime();
  const state: SubscriptionState =
    t < periodEnd.getTime()
      ? h.paidUntil && h.paidUntil.getTime() > t
        ? 'ACTIVE'
        : 'TRIAL'
      : t < pausesAt.getTime()
        ? 'GRACE'
        : 'PAUSED';
  return { state, periodEnd, pausesAt };
}

/** The assistant and online booking run in every state but PAUSED. */
export const servicesOn = (state: SubscriptionState) => state !== 'PAUSED';

export const planIncludes = (plan: PlanTier, channel: 'WEB' | 'WHATSAPP' | 'VOICE') =>
  PLANS[plan].channels.includes(channel);

/** Adds calendar months in UTC, keeping the day where it exists (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}
