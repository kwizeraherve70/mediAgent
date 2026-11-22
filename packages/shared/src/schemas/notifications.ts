import { z } from 'zod';

import type { ContactChannel } from './patients';

export const NOTIFICATION_KINDS = [
  'BOOKING_CONFIRMED',
  'BOOKING_REQUESTED',
  'BOOKING_APPROVED',
  'BOOKING_DECLINED',
  'BOOKING_CANCELLED',
  'BOOKING_RESCHEDULED',
  'REMINDER_24H',
  'REMINDER_1H',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_STATUSES = [
  'QUEUED',
  'SENDING',
  'SENT',
  'FAILED',
  'SKIPPED',
  'CANCELLED',
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const listNotificationsQuerySchema = z.object({
  status: z.enum(NOTIFICATION_STATUSES).optional(),
  appointmentId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type ListNotificationsQuery = z.input<typeof listNotificationsQuerySchema>;

/** Staff view of one message. The recipient is masked; message text is never returned. */
export interface NotificationDto {
  id: string;
  appointmentId: string;
  appointmentStartsAt: string;
  patientId: string;
  patientName: string | null;
  kind: NotificationKind;
  status: NotificationStatus;
  channel: ContactChannel | null;
  recipient: string | null;
  scheduledFor: string;
  sentAt: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}
