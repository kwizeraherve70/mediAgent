import type { AppointmentStatus, NotificationKind } from '@mediagent/db';

import type { AppointmentEventType } from './events';

export interface PlannedNotification {
  kind: NotificationKind;
  scheduledFor: Date;
}

export interface NotificationPlan {
  create: PlannedNotification[];
  /** Appointments whose still-queued reminders must be cancelled. */
  cancelRemindersFor: string[];
}

export const REMINDER_KINDS = ['REMINDER_24H', 'REMINDER_1H'] as const satisfies NotificationKind[];

const REMINDER_OFFSETS_MS: Record<(typeof REMINDER_KINDS)[number], number> = {
  REMINDER_24H: 24 * 60 * 60_000,
  REMINDER_1H: 60 * 60_000,
};

/** Reminders whose send time is still ahead. A booking made 3 hours out gets only the 1 h reminder. */
export function planReminders(startsAt: Date, now: Date): PlannedNotification[] {
  return REMINDER_KINDS.map((kind) => ({
    kind,
    scheduledFor: new Date(startsAt.getTime() - REMINDER_OFFSETS_MS[kind]),
  })).filter((r) => r.scheduledFor > now);
}

/**
 * Pure: which messages an outbox event produces. Whether each is still worth sending is decided
 * again at send time (`isStillRelevant`), because the appointment may change in between.
 */
export function planNotifications(
  type: AppointmentEventType,
  appointment: { id: string; status: AppointmentStatus; startsAt: Date },
  now: Date,
  previousAppointmentId?: string,
): NotificationPlan {
  const immediate = (kind: NotificationKind): PlannedNotification => ({ kind, scheduledFor: now });
  const reminders = () => planReminders(appointment.startsAt, now);

  switch (type) {
    case 'appointment.confirmed':
      return { create: [immediate('BOOKING_CONFIRMED'), ...reminders()], cancelRemindersFor: [] };
    case 'appointment.requested':
      return { create: [immediate('BOOKING_REQUESTED')], cancelRemindersFor: [] };
    case 'appointment.approved':
      return { create: [immediate('BOOKING_APPROVED'), ...reminders()], cancelRemindersFor: [] };
    case 'appointment.declined':
      return { create: [immediate('BOOKING_DECLINED')], cancelRemindersFor: [appointment.id] };
    case 'appointment.cancelled':
      return { create: [immediate('BOOKING_CANCELLED')], cancelRemindersFor: [appointment.id] };
    case 'appointment.rescheduled':
      return {
        create: [
          immediate('BOOKING_RESCHEDULED'),
          ...(appointment.status === 'CONFIRMED' ? reminders() : []),
        ],
        cancelRemindersFor: previousAppointmentId ? [previousAppointmentId] : [],
      };
    case 'appointment.closed':
      return { create: [], cancelRemindersFor: [appointment.id] };
  }
}

/** Checked right before sending: a late or outdated message is skipped rather than sent. */
export function isStillRelevant(
  kind: NotificationKind,
  appointment: { status: AppointmentStatus; startsAt: Date },
  now: Date,
): boolean {
  if (appointment.startsAt <= now) return false;
  switch (kind) {
    case 'BOOKING_CONFIRMED':
    case 'BOOKING_APPROVED':
    case 'REMINDER_24H':
    case 'REMINDER_1H':
      return appointment.status === 'CONFIRMED';
    case 'BOOKING_REQUESTED':
      return appointment.status === 'PENDING';
    case 'BOOKING_RESCHEDULED':
      return appointment.status === 'PENDING' || appointment.status === 'CONFIRMED';
    case 'BOOKING_DECLINED':
    case 'BOOKING_CANCELLED':
      return appointment.status === 'CANCELLED';
  }
}
