import { z } from 'zod';

import { LOCALES } from '../constants/locales';
import { STAFF_ROLES } from '../constants/roles';

/** Emails are compared and stored lowercase. */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** Policy for new passwords. Login accepts any string so old passwords keep working if the policy changes. */
export const newPasswordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters');

export const hospitalSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid hospital identifier')
  .max(64);

export const localeSchema = z.enum(LOCALES);

// ---------- staff ----------

export const staffLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type StaffLoginInput = z.infer<typeof staffLoginSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: newPasswordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) });
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

// ---------- patient ----------

/** Patients sign in with their email and a 6-digit code sent to it. */
export const patientOtpRequestSchema = z.object({
  hospitalSlug: hospitalSlugSchema,
  email: emailSchema,
  locale: localeSchema.optional(),
});
export type PatientOtpRequestInput = z.infer<typeof patientOtpRequestSchema>;

export const patientOtpVerifySchema = z.object({
  hospitalSlug: hospitalSlugSchema,
  email: emailSchema,
  code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'),
  /** The patient ticked "I agree" to the privacy notice (needed until they agreed to the current one). */
  acceptPrivacy: z.boolean().optional(),
});
export type PatientOtpVerifyInput = z.infer<typeof patientOtpVerifySchema>;

// ---------- responses ----------

export const accessTokenResponseSchema = z.object({
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int(),
});
export type AccessTokenResponse = z.infer<typeof accessTokenResponseSchema>;

export const staffProfileSchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  locale: localeSchema,
  isSuperAdmin: z.boolean(),
  emailVerified: z.boolean(),
  memberships: z.array(
    z.object({
      hospitalId: z.string(),
      hospitalName: z.string(),
      hospitalSlug: z.string(),
      role: z.enum(STAFF_ROLES),
    }),
  ),
});
export type StaffProfile = z.infer<typeof staffProfileSchema>;

export const patientProfileSchema = z.object({
  id: z.string(),
  hospitalId: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  fullName: z.string().nullable(),
  locale: localeSchema,
  hasCompletedProfile: z.boolean(),
  /** Agreed to the current privacy notice. */
  privacyConsentCurrent: z.boolean(),
});
export type PatientProfile = z.infer<typeof patientProfileSchema>;

export const otpRequestedResponseSchema = z.object({ expiresIn: z.number().int() });
export type OtpRequestedResponse = z.infer<typeof otpRequestedResponseSchema>;
