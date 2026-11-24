import { normalize } from './normalize';

/**
 * A reply saying an appointment is booked or confirmed. Used only while a time is merely held:
 * the model must not tell the patient they are booked unless `confirmBooking` succeeded.
 */
const PATTERNS: RegExp[] = [
  // English
  /\b(is|are|has been|have been|now) (now )?(confirmed|booked|scheduled)\b/,
  /\b(i'?ve|i have|we'?ve|we have) (now )?(booked|confirmed|scheduled)\b/,
  /\byou'?re (all )?(booked|set|confirmed)\b/,
  /\bbooking (is )?(confirmed|complete|done)\b/,
  // French
  /\b(est|a ete|sont|ont ete) (bien )?(confirme|reserve|enregistre)e?s?\b/,
  /\b(j'ai|nous avons) (bien )?(confirme|reserve|enregistre)\b/,
  /\brendez-vous (est )?confirme\b/,
  // Kinyarwanda
  /\b(yemejwe|byemejwe|cyemejwe|yanditswe|byanditswe|yafashwe|byakozwe)\b/,
  /\b(nayemeje|nabyemeje|nayanditse)\b/,
];

export function claimsBooked(reply: string): boolean {
  const t = normalize(reply);
  return PATTERNS.some((pattern) => pattern.test(t));
}
