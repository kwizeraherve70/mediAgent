import { z } from 'zod';

import { STAFF_ROLES } from '../constants/roles';
import { findOverlap, isWithin } from '../lib/time-ranges';

import { emailSchema, localeSchema, newPasswordSchema } from './auth';
import { phoneE164Schema } from './common';

// ---------- building blocks ----------

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const weekdaySchema = z.number().int().min(1).max(7);
export const minuteOfDaySchema = z.number().int().min(0).max(1440);
export const isoDateSchema = z.iso.date();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const weekdayRangeSchema = z
  .object({ weekday: weekdaySchema, startMinute: minuteOfDaySchema, endMinute: minuteOfDaySchema })
  .refine((r) => r.startMinute < r.endMinute, {
    message: 'Start must be before end',
    path: ['endMinute'],
  });
export type WeekdayRangeInput = z.infer<typeof weekdayRangeSchema>;

// ---------- hospital ----------

/** 30 days to 10 years. */
const retentionDays = z.coerce.number().int().min(30).max(3650);

export const updateHospitalSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  address: optionalText(300),
  phone: optionalText(40),
  email: z.union([emailSchema, z.literal('').transform(() => null), z.null()]).optional(),
  defaultLocale: localeSchema.optional(),
  /** From Meta's WhatsApp Manager (digits). Empty clears it and switches WhatsApp off. */
  whatsappPhoneNumberId: z
    .union([
      z
        .string()
        .trim()
        .regex(/^\d{5,30}$/, 'A WhatsApp phone number id is digits only'),
      z.literal('').transform(() => null),
      z.null(),
    ])
    .optional(),
  /** From the Vapi dashboard (Phone Numbers). Empty clears it and switches voice off. */
  vapiPhoneNumberId: z
    .union([
      z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9-]{8,100}$/, 'Use the phone number id shown in Vapi'),
      z.literal('').transform(() => null),
      z.null(),
    ])
    .optional(),
  voiceTransferNumber: z
    .union([phoneE164Schema, z.literal('').transform(() => null), z.null()])
    .optional(),
  chatRetentionDays: retentionDays.optional(),
  notificationRetentionDays: retentionDays.optional(),
  auditRetentionDays: retentionDays.optional(),
});
export type UpdateHospitalInput = z.infer<typeof updateHospitalSchema>;

export const operatingHoursSchema = z.object({
  days: z
    .array(
      z
        .object({
          weekday: weekdaySchema,
          openMinute: minuteOfDaySchema,
          closeMinute: minuteOfDaySchema,
        })
        .refine((d) => d.openMinute < d.closeMinute, {
          message: 'Opening must be before closing',
          path: ['closeMinute'],
        }),
    )
    .max(7)
    .refine((days) => new Set(days.map((d) => d.weekday)).size === days.length, {
      message: 'Each weekday can appear only once',
    }),
});
export type OperatingHoursInput = z.infer<typeof operatingHoursSchema>;

export const createHolidaySchema = z.object({
  date: isoDateSchema,
  name: z.string().trim().min(1).max(120),
});
export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;

export const bookingPolicySchema = z.object({
  horizonDays: z.number().int().min(1).max(365),
  cancelCutoffMinutes: z.number().int().min(0).max(10_080),
  holdMinutes: z.number().int().min(1).max(30),
});
export type BookingPolicyInput = z.infer<typeof bookingPolicySchema>;

// ---------- departments ----------

const keywordsSchema = z
  .array(z.string().trim().toLowerCase().min(1).max(50))
  .max(50)
  .transform((list) => [...new Set(list)]);

export const createDepartmentSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: optionalText(1000),
  serviceKeywords: keywordsSchema.default([]),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});
export type CreateDepartmentInput = z.input<typeof createDepartmentSchema>;

export const updateDepartmentSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: optionalText(1000),
  serviceKeywords: keywordsSchema.optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateDepartmentInput = z.input<typeof updateDepartmentSchema>;

// ---------- doctors ----------

const doctorSettingsShape = {
  departmentId: z.uuid().nullable().optional(),
  title: z.string().trim().min(2).max(100),
  bio: optionalText(1000),
  slotMinutes: z.number().int().min(5).max(240).multipleOf(5),
  maxDailyBookings: z.number().int().min(1).max(200).nullable().optional(),
  minNoticeMinutes: z.number().int().min(0).max(10_080),
  requiresApproval: z.boolean(),
  isBookable: z.boolean(),
};

/** Creates a doctor profile. A new email gets an invitation; an existing staff email is reused. */
export const createDoctorSchema = z.object({
  email: emailSchema,
  fullName: z.string().trim().min(2).max(120),
  phone: phoneE164Schema.optional(),
  ...doctorSettingsShape,
  slotMinutes: doctorSettingsShape.slotMinutes.default(30),
  minNoticeMinutes: doctorSettingsShape.minNoticeMinutes.default(120),
  requiresApproval: doctorSettingsShape.requiresApproval.default(false),
  isBookable: doctorSettingsShape.isBookable.default(true),
});
export type CreateDoctorInput = z.input<typeof createDoctorSchema>;

export const updateDoctorSchema = z.object(doctorSettingsShape).partial();
export type UpdateDoctorInput = z.input<typeof updateDoctorSchema>;

export const weeklyScheduleSchema = z
  .object({
    workingHours: z.array(weekdayRangeSchema).max(50),
    breaks: z.array(weekdayRangeSchema).max(50),
  })
  .superRefine((schedule, ctx) => {
    if (findOverlap(schedule.workingHours)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Working hours overlap on the same day',
        path: ['workingHours'],
      });
    }
    if (findOverlap(schedule.breaks)) {
      ctx.addIssue({ code: 'custom', message: 'Breaks overlap on the same day', path: ['breaks'] });
    }
    schedule.breaks.forEach((range, index) => {
      if (!isWithin(range, schedule.workingHours)) {
        ctx.addIssue({
          code: 'custom',
          message: 'A break must be inside working hours',
          path: ['breaks', index],
        });
      }
    });
  });
export type WeeklyScheduleInput = z.infer<typeof weeklyScheduleSchema>;

const MAX_BLOCK_DAYS = 90;
export const createTimeBlockSchema = z
  .object({
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    reason: optionalText(200),
  })
  .refine((b) => new Date(b.startsAt) < new Date(b.endsAt), {
    message: 'Start must be before end',
    path: ['endsAt'],
  })
  .refine(
    (b) =>
      new Date(b.endsAt).getTime() - new Date(b.startsAt).getTime() <= MAX_BLOCK_DAYS * 86_400_000,
    { message: `A block can last at most ${MAX_BLOCK_DAYS} days`, path: ['endsAt'] },
  );
export type CreateTimeBlockInput = z.infer<typeof createTimeBlockSchema>;

// ---------- staff ----------

/** Doctors are added through the doctors endpoint (it also creates their profile). */
export const INVITABLE_ROLES = ['HOSPITAL_ADMIN', 'RECEPTIONIST'] as const;

export const inviteStaffSchema = z.object({
  email: emailSchema,
  fullName: z.string().trim().min(2).max(120),
  role: z.enum(INVITABLE_ROLES),
  phone: phoneE164Schema.optional(),
});
export type InviteStaffInput = z.infer<typeof inviteStaffSchema>;

export const updateStaffSchema = z
  .object({ role: z.enum(STAFF_ROLES).optional(), isActive: z.boolean().optional() })
  .refine((v) => v.role !== undefined || v.isActive !== undefined, {
    message: 'Nothing to update',
  });
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

export const acceptInvitationSchema = z.object({
  token: z.string().min(20).max(200),
  password: newPasswordSchema,
});
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;

// ---------- response DTOs ----------

export interface OperatingHoursDto {
  days: { weekday: number; openMinute: number; closeMinute: number }[];
}

export interface HolidayDto {
  id: string;
  date: string;
  name: string;
}

export type BookingPolicyDto = BookingPolicyInput;

export interface DepartmentDto {
  id: string;
  name: string;
  description: string | null;
  serviceKeywords: string[];
  sortOrder: number;
  isActive: boolean;
  doctorCount: number;
}

export interface DoctorDto {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  departmentId: string | null;
  departmentName: string | null;
  title: string;
  bio: string | null;
  slotMinutes: number;
  maxDailyBookings: number | null;
  minNoticeMinutes: number;
  requiresApproval: boolean;
  isBookable: boolean;
  accountStatus: StaffStatus;
}

export type WeeklyScheduleDto = WeeklyScheduleInput;

export interface TimeBlockDto {
  id: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
}

export type StaffStatus = 'ACTIVE' | 'INVITED' | 'INACTIVE';

export interface StaffMemberDto {
  userId: string;
  fullName: string;
  email: string;
  role: (typeof STAFF_ROLES)[number];
  status: StaffStatus;
  hasDoctorProfile: boolean;
}
