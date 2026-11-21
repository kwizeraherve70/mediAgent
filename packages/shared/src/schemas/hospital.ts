import { z } from 'zod';

import { STAFF_ROLES } from '../constants/roles';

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
});
export type HospitalDto = z.infer<typeof hospitalSchema>;

/** What anyone may see on a hospital's public booking page. */
export const publicHospitalSchema = hospitalSchema.pick({
  slug: true,
  name: true,
  address: true,
  phone: true,
  timezone: true,
  defaultLocale: true,
});
export type PublicHospitalDto = z.infer<typeof publicHospitalSchema>;

export const hospitalMemberSchema = z.object({
  userId: z.string(),
  fullName: z.string(),
  email: z.string(),
  role: z.enum(STAFF_ROLES),
  isActive: z.boolean(),
});
export type HospitalMemberDto = z.infer<typeof hospitalMemberSchema>;
