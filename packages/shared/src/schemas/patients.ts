import { z } from 'zod';

import { LOCALES } from '../constants/locales';

import { emailSchema } from './auth';
import { phoneE164Schema } from './common';

/** Contact channels stored on a patient. Notifications are email-only for now (WhatsApp in Phase 8). */
export const CONTACT_CHANNELS = ['SMS', 'WHATSAPP', 'EMAIL'] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

const optionalEmail = z
  .union([emailSchema, z.literal('').transform(() => null), z.null()])
  .optional();
const optionalPhone = z
  .union([phoneE164Schema, z.literal('').transform(() => null), z.null()])
  .optional();
const optionalHospitalPatientId = z
  .union([z.string().trim().min(1).max(64), z.literal('').transform(() => null), z.null()])
  .optional();

/**
 * Reception registers a patient who called or walked in. The name is required, plus at least one
 * way to reach them. Without an email the patient can be booked but receives no messages.
 */
export const createPatientSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    email: optionalEmail,
    phone: optionalPhone,
    locale: z.enum(LOCALES).default('en'),
    hospitalPatientId: optionalHospitalPatientId,
    /** Reception confirms the patient agreed to the privacy notice (recorded as their consent). */
    privacyConsent: z.literal(true, { message: 'The patient must agree to the privacy notice' }),
  })
  .refine((p) => Boolean(p.email || p.phone), {
    path: ['email'],
    message: 'Give an email or a phone number',
  });
export type CreatePatientInput = z.input<typeof createPatientSchema>;

export const updatePatientSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: optionalEmail,
  phone: optionalPhone,
  locale: z.enum(LOCALES).optional(),
  hospitalPatientId: optionalHospitalPatientId,
});
export type UpdatePatientInput = z.input<typeof updatePatientSchema>;

/** Search by name, email, phone digits, or hospital patient id. Empty `q` lists the most recent. */
export const searchPatientsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SearchPatientsQuery = z.input<typeof searchPatientsQuerySchema>;

export interface PatientDto {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  locale: (typeof LOCALES)[number];
  hospitalPatientId: string | null;
  /** True once the patient has signed in with a code sent to this email. */
  emailVerified: boolean;
  /** When the patient last agreed to the privacy notice, and to which version. */
  privacyConsentAt: string | null;
  privacyConsentVersion: string | null;
  /** The patient's details were erased on request (the record stays for statistics). */
  erased: boolean;
  createdAt: string;
}
