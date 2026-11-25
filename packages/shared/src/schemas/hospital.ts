import { z } from 'zod';

import { localeSchema } from './auth';

export const hospitalSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  timezone: z.string(),
  defaultLocale: localeSchema,
  /** Meta's phone number id of the hospital's WhatsApp number; null = no WhatsApp channel. */
  whatsappPhoneNumberId: z.string().nullable(),
  /** Vapi's id of the hospital's phone line; null = no voice assistant. */
  vapiPhoneNumberId: z.string().nullable(),
  /** Reception number the voice assistant transfers callers to (E.164); null = callback. */
  voiceTransferNumber: z.string().nullable(),
  /** Data retention in days (applied nightly; placeholders until legal confirms). */
  chatRetentionDays: z.number().int(),
  notificationRetentionDays: z.number().int(),
  auditRetentionDays: z.number().int(),
});
export type HospitalDto = z.infer<typeof hospitalSchema>;

/** What anyone may see on a hospital's public booking page. */
export const publicHospitalSchema = hospitalSchema.pick({
  id: true,
  slug: true,
  name: true,
  address: true,
  phone: true,
  timezone: true,
  defaultLocale: true,
});
export type PublicHospitalDto = z.infer<typeof publicHospitalSchema>;
