import type { Locale, NotificationKind } from '@mediagent/db';

/**
 * WhatsApp message templates, one per notification kind. Outside the 24-hour window WhatsApp only
 * delivers templates Meta has approved, so these names must match the approved templates exactly.
 *
 * [Template names to confirm with Meta]: the names below are placeholders. The proposed body
 * texts to submit are in docs/whatsapp-templates.md; every template takes the same body
 * parameters, in this order: {{1}} hospital name, {{2}} doctor, {{3}} date and time.
 */
export const WHATSAPP_TEMPLATE_NAMES: Record<NotificationKind, string> = {
  BOOKING_CONFIRMED: 'mediagent_booking_confirmed',
  BOOKING_REQUESTED: 'mediagent_booking_requested',
  BOOKING_APPROVED: 'mediagent_booking_approved',
  BOOKING_DECLINED: 'mediagent_booking_declined',
  BOOKING_CANCELLED: 'mediagent_booking_cancelled',
  BOOKING_RESCHEDULED: 'mediagent_booking_rescheduled',
  REMINDER_24H: 'mediagent_reminder_24h',
  REMINDER_1H: 'mediagent_reminder_1h',
};

/** Variants with their own approved template (same parameters). */
export const WHATSAPP_TEMPLATE_VARIANTS = {
  /** BOOKING_CANCELLED when the hospital (not the patient) cancelled. */
  cancelledByHospital: 'mediagent_booking_cancelled_by_hospital',
  /** BOOKING_RESCHEDULED when the new time waits for the doctor's approval. */
  rescheduledPending: 'mediagent_booking_rescheduled_pending',
} as const;

/** Meta's template language codes (Kinyarwanda is `rw_RW`, checked 2026-11-24). */
export const WHATSAPP_TEMPLATE_LANGUAGE: Record<Locale, string> = {
  en: 'en',
  fr: 'fr',
  rw: 'rw_RW',
};

export function whatsappTemplate(
  kind: NotificationKind,
  locale: Locale,
  values: { hospital: string; doctor: string; when: string },
  variant: { byHospital?: boolean; awaitingApproval?: boolean } = {},
) {
  const name =
    kind === 'BOOKING_CANCELLED' && variant.byHospital
      ? WHATSAPP_TEMPLATE_VARIANTS.cancelledByHospital
      : kind === 'BOOKING_RESCHEDULED' && variant.awaitingApproval
        ? WHATSAPP_TEMPLATE_VARIANTS.rescheduledPending
        : WHATSAPP_TEMPLATE_NAMES[kind];
  return {
    name,
    language: WHATSAPP_TEMPLATE_LANGUAGE[locale],
    parameters: [values.hospital, values.doctor, values.when],
  };
}
