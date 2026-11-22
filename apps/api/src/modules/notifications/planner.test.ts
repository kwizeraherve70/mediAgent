import { describe, expect, it } from 'vitest';

import { isStillRelevant, planNotifications, planReminders } from './planner';

const now = new Date('2026-11-24T08:00:00Z');
const inThreeDays = new Date('2026-11-27T07:00:00Z');
const hour = 60 * 60_000;

describe('planReminders', () => {
  it('schedules 24 h and 1 h before the start', () => {
    expect(planReminders(inThreeDays, now)).toEqual([
      { kind: 'REMINDER_24H', scheduledFor: new Date(inThreeDays.getTime() - 24 * hour) },
      { kind: 'REMINDER_1H', scheduledFor: new Date(inThreeDays.getTime() - hour) },
    ]);
  });

  it('drops reminders whose time has already passed', () => {
    const inThreeHours = new Date(now.getTime() + 3 * hour);
    expect(planReminders(inThreeHours, now).map((r) => r.kind)).toEqual(['REMINDER_1H']);
    expect(planReminders(new Date(now.getTime() + 30 * 60_000), now)).toEqual([]);
  });
});

describe('planNotifications', () => {
  const confirmed = { id: 'a1', status: 'CONFIRMED' as const, startsAt: inThreeDays };

  it('confirms immediately and schedules reminders', () => {
    const plan = planNotifications('appointment.confirmed', confirmed, now);
    expect(plan.create.map((n) => n.kind)).toEqual([
      'BOOKING_CONFIRMED',
      'REMINDER_24H',
      'REMINDER_1H',
    ]);
    expect(plan.create[0]?.scheduledFor).toEqual(now);
  });

  it('sends no reminders for a request awaiting approval', () => {
    const plan = planNotifications(
      'appointment.requested',
      { ...confirmed, status: 'PENDING' },
      now,
    );
    expect(plan.create.map((n) => n.kind)).toEqual(['BOOKING_REQUESTED']);
  });

  it('schedules reminders once a request is approved', () => {
    const plan = planNotifications('appointment.approved', confirmed, now);
    expect(plan.create.map((n) => n.kind)).toContain('REMINDER_1H');
  });

  it('cancels reminders when an appointment is cancelled, declined, or closed', () => {
    for (const type of [
      'appointment.cancelled',
      'appointment.declined',
      'appointment.closed',
    ] as const) {
      expect(planNotifications(type, confirmed, now).cancelRemindersFor).toEqual(['a1']);
    }
  });

  it('moves reminders to the new appointment on reschedule', () => {
    const plan = planNotifications('appointment.rescheduled', confirmed, now, 'old');
    expect(plan.cancelRemindersFor).toEqual(['old']);
    expect(plan.create.map((n) => n.kind)).toEqual([
      'BOOKING_RESCHEDULED',
      'REMINDER_24H',
      'REMINDER_1H',
    ]);
    const pending = planNotifications(
      'appointment.rescheduled',
      { ...confirmed, status: 'PENDING' },
      now,
      'old',
    );
    expect(pending.create.map((n) => n.kind)).toEqual(['BOOKING_RESCHEDULED']);
  });
});

describe('isStillRelevant', () => {
  it('skips anything once the appointment has started', () => {
    expect(isStillRelevant('REMINDER_1H', { status: 'CONFIRMED', startsAt: now }, now)).toBe(false);
  });

  it('skips reminders and confirmations for a cancelled appointment', () => {
    const cancelled = { status: 'CANCELLED' as const, startsAt: inThreeDays };
    expect(isStillRelevant('REMINDER_24H', cancelled, now)).toBe(false);
    expect(isStillRelevant('BOOKING_CONFIRMED', cancelled, now)).toBe(false);
    expect(isStillRelevant('BOOKING_CANCELLED', cancelled, now)).toBe(true);
  });

  it('sends a request notice only while it is still pending', () => {
    expect(
      isStillRelevant('BOOKING_REQUESTED', { status: 'PENDING', startsAt: inThreeDays }, now),
    ).toBe(true);
    expect(
      isStillRelevant('BOOKING_REQUESTED', { status: 'CONFIRMED', startsAt: inThreeDays }, now),
    ).toBe(false);
  });
});
