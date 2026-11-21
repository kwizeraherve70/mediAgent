import { z } from 'zod';

/** International phone number in E.164 format, e.g. +250788123456. */
export const phoneE164Schema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, 'Phone number must be in E.164 format, e.g. +250788123456');

export const idSchema = z.string().min(1);

export const isoDateTimeSchema = z.iso.datetime({ offset: true });
