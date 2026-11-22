import { z } from 'zod';

import { LOCALES } from '../constants/locales';

import { phoneE164Schema } from './common';

export const CONTACT_CHANNELS = ['SMS', 'WHATSAPP', 'EMAIL'] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

const optionalEmail = z
  .union([z.email().max(254), z.literal('').transform(() => null), z.null()])
  .optional();
const optionalHospitalPatientId = z
  .union([z.string().trim().min(1).max(64), z.literal('').transform(() => null), z.null()])
  .optional();

/** Reception registers a patient who called or walked in. The name is required for staff. */
export const createPatientSchema = z.object({
  phone: phoneE164Schema,
  fullName: z.string().trim().min(2).max(120),
  email: optionalEmail,
  preferredChannel: z.enum(CONTACT_CHANNELS).default('SMS'),
  locale: z.enum(LOCALES).default('en'),
  hospitalPatientId: optionalHospitalPatientId,
});
export type CreatePatientInput = z.input<typeof createPatientSchema>;

export const updatePatientSchema = z.object({
  phone: phoneE164Schema.optional(),
  fullName: z.string().trim().min(2).max(120).optional(),
  email: optionalEmail,
  preferredChannel: z.enum(CONTACT_CHANNELS).optional(),
  locale: z.enum(LOCALES).optional(),
  hospitalPatientId: optionalHospitalPatientId,
});
export type UpdatePatientInput = z.input<typeof updatePatientSchema>;

/** Search by name, phone digits, or hospital patient id. Empty `q` lists the most recent. */
export const searchPatientsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SearchPatientsQuery = z.input<typeof searchPatientsQuerySchema>;

export interface PatientDto {
  id: string;
  fullName: string | null;
  phone: string;
  email: string | null;
  preferredChannel: ContactChannel;
  locale: (typeof LOCALES)[number];
  hospitalPatientId: string | null;
  phoneVerified: boolean;
  createdAt: string;
}
