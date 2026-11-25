import { z } from 'zod';

import { type CHANNELS } from '../constants/channels';

import { type HANDOFF_REASONS } from './inbox';

const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

/** Longest period one report covers (local days, inclusive). */
export const REPORT_MAX_DAYS = 366;

/** `from` / `to` are hospital-local dates, inclusive. Default: the last 30 days up to today. */
export const reportQuerySchema = z.object({
  from: localDate.optional(),
  to: localDate.optional(),
});
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const CONVERSATION_CHANNELS = ['WEB', 'WHATSAPP', 'VOICE'] as const;

/** Attended vs no-show among appointments that took place (start in the period). */
export interface AttendanceDto {
  attended: number;
  noShow: number;
  /** noShow / (attended + noShow), or null when nothing was recorded. */
  noShowRate: number | null;
}

export interface ReportDto {
  range: { from: string; to: string; timeZone: string; days: number };

  /** Appointments created in the period that got past "held" (booked or requested). */
  bookings: {
    total: number;
    byChannel: { channel: (typeof CHANNELS)[number]; count: number }[];
    /** Of those, cancelled since. */
    cancelled: number;
  };

  /** Conversations with the assistant started in the period (with at least one patient line). */
  assistant: {
    total: number;
    byChannel: { channel: (typeof CONVERSATION_CHANNELS)[number]; count: number }[];
    /** A booking, move or cancellation done by the assistant, no person involved. */
    resolved: number;
    /** A person was asked for, or joined. */
    handedOver: number;
    /** Neither: questions answered, or the patient left. */
    other: number;
    resolutionRate: number | null;
    handoffRate: number | null;
    handoffReasons: { reason: (typeof HANDOFF_REASONS)[number]; count: number }[];
  };

  /** Appointments that started in the period, by outcome. */
  attendance: AttendanceDto & {
    /** Started, still confirmed: nobody recorded attended or no-show. */
    unmarked: number;
  };

  /** Per doctor: booked minutes against schedule capacity in the period. */
  utilization: {
    doctors: {
      doctorId: string;
      name: string;
      bookedMinutes: number;
      capacityMinutes: number;
      /** booked / capacity (can exceed 1 when bookings are added outside the schedule). */
      rate: number | null;
    }[];
    overall: { bookedMinutes: number; capacityMinutes: number; rate: number | null };
  };

  /** Hospital-local times. Index 0 = 00:00–00:59; weekday index 0 = Monday. */
  peaks: {
    /** Appointments (that took place or are booked) by start hour. */
    byStartHour: number[];
    /** By start weekday. */
    byStartWeekday: number[];
    /** Bookings by the hour they were made (when patients book). */
    byBookingHour: number[];
  };

  /** Reminders for appointments that started in the period, and no-shows with and without one. */
  reminders: {
    sent: number;
    failed: number;
    skipped: number;
    withReminder: AttendanceDto;
    withoutReminder: AttendanceDto;
  };
}
