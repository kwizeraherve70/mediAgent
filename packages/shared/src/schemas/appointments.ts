import { z } from 'zod';

import { APPOINTMENT_STATUSES } from '../constants/appointment-status';
import { CHANNELS } from '../constants/channels';

import { phoneE164Schema } from './common';
import { isoDateSchema } from './config';

const MAX_RANGE_DAYS = 31;

/** A date range in the hospital's local calendar, inclusive. */
export const availabilityQuerySchema = z
  .object({
    from: isoDateSchema,
    to: isoDateSchema,
  })
  .refine((q) => q.from <= q.to, { message: '`from` must not be after `to`', path: ['to'] })
  .refine(
    (q) =>
      (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / 86_400_000 <
      MAX_RANGE_DAYS,
    { message: `At most ${MAX_RANGE_DAYS} days per request`, path: ['to'] },
  );
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

export const departmentAvailabilityQuerySchema = z.object({
  departmentId: z.uuid(),
  from: isoDateSchema,
  to: isoDateSchema,
});

export const createHoldSchema = z.object({
  doctorId: z.uuid(),
  startsAt: z.iso.datetime({ offset: true }),
  /** Required when staff book on a patient's behalf; ignored for patients (taken from their session). */
  patientId: z.uuid().optional(),
  channel: z.enum(CHANNELS).default('WEB_FORM'),
});
export type CreateHoldInput = z.input<typeof createHoldSchema>;

export const rescheduleSchema = z.object({
  startsAt: z.iso.datetime({ offset: true }),
  /** Move to another doctor (same hospital). Defaults to the current doctor. */
  doctorId: z.uuid().optional(),
});
export type RescheduleInput = z.infer<typeof rescheduleSchema>;

export const cancelAppointmentSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});
export type CancelAppointmentInput = z.infer<typeof cancelAppointmentSchema>;

/** Staff-driven transitions. Cancelling has its own endpoint (it applies cutoff rules for patients). */
export const STAFF_TRANSITION_TARGETS = ['CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'] as const;
export const updateAppointmentStatusSchema = z.object({
  status: z.enum(STAFF_TRANSITION_TARGETS),
  note: z.string().trim().max(300).optional(),
});
export type UpdateAppointmentStatusInput = z.infer<typeof updateAppointmentStatusSchema>;

export const listAppointmentsQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  doctorId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  status: z.enum(APPOINTMENT_STATUSES).optional(),
});
export type ListAppointmentsQuery = z.infer<typeof listAppointmentsQuerySchema>;

/** What a signed-in patient may change. Their email is their login, so it isn't editable here. */
export const updatePatientProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.union([phoneE164Schema, z.literal('').transform(() => null), z.null()]).optional(),
  locale: z.enum(['en', 'rw', 'fr']).optional(),
});
export type UpdatePatientProfileInput = z.infer<typeof updatePatientProfileSchema>;

// ---------- DTOs ----------

export interface SlotDto {
  doctorId: string;
  startsAt: string;
  endsAt: string;
}

export interface DoctorAvailabilityDto {
  doctorId: string;
  timezone: string;
  slotMinutes: number;
  slots: SlotDto[];
}

export interface DepartmentAvailabilityDto {
  departmentId: string;
  timezone: string;
  doctors: { doctorId: string; fullName: string; title: string }[];
  slots: SlotDto[];
}

export type AppointmentStatusDto = (typeof APPOINTMENT_STATUSES)[number];

export interface AppointmentDto {
  id: string;
  hospitalId: string;
  doctorId: string;
  doctorName: string;
  departmentName: string | null;
  /** The doctor approves each booking, so confirming a hold leads to PENDING. Current value. */
  doctorRequiresApproval: boolean;
  patientId: string;
  patientName: string | null;
  patientEmail: string | null;
  patientPhone: string | null;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatusDto;
  channel: (typeof CHANNELS)[number];
  /** Only for HELD appointments. */
  holdExpiresAt: string | null;
  rescheduledFromId: string | null;
  cancelReason: string | null;
  createdAt: string;
}
