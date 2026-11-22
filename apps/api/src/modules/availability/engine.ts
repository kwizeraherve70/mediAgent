/**
 * The deterministic availability engine (Phase 3). Pure: no database, no clock — every input is
 * passed in, so the same inputs always give the same slots and every rule is unit-testable.
 *
 * A slot is offered when ALL of these hold:
 *   1. its date is not a hospital holiday,
 *   2. it fits entirely inside one of the doctor's working ranges for that weekday
 *      (slots are aligned to the start of the range and step by `slotMinutes`),
 *   3. it does not overlap a break, a time block, or an existing active appointment,
 *   4. it starts at least `minNoticeMinutes` after `now`, and no later than `now + horizonDays`,
 *   5. the doctor has fewer than `maxDailyBookings` active appointments that local day.
 *
 * Availability is advisory. PostgreSQL's exclusion constraint is still the final authority when
 * a slot is actually held (Invariant 1).
 */
import { addDays, eachDate, isoWeekday, localToUtc, utcToLocalDate } from '@/lib/time';

export interface WeeklyRange {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

export interface Interval {
  startsAt: Date;
  endsAt: Date;
}

export interface AvailabilityInput {
  timeZone: string;
  /** Local calendar dates, inclusive. */
  from: string;
  to: string;
  now: Date;
  doctor: {
    slotMinutes: number;
    minNoticeMinutes: number;
    maxDailyBookings: number | null;
    isBookable: boolean;
  };
  horizonDays: number;
  workingHours: WeeklyRange[];
  breaks: WeeklyRange[];
  /** Local dates the hospital is closed. */
  holidays: string[];
  timeBlocks: Interval[];
  /** Active appointments (PENDING, CONFIRMED, unexpired HELD) of this doctor. */
  appointments: Interval[];
}

export interface Slot {
  startsAt: Date;
  endsAt: Date;
}

const overlaps = (a: Interval, b: Interval) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;

export function computeSlots(input: AvailabilityInput): Slot[] {
  const { doctor, timeZone } = input;
  if (!doctor.isBookable) return [];

  const earliest = new Date(input.now.getTime() + doctor.minNoticeMinutes * 60_000);
  const latest = new Date(input.now.getTime() + input.horizonDays * 86_400_000);
  const holidays = new Set(input.holidays);
  const slots: Slot[] = [];

  // Count active appointments per local day for the daily cap.
  const perDay = new Map<string, number>();
  for (const a of input.appointments) {
    const day = utcToLocalDate(a.startsAt, timeZone);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }

  for (const date of eachDate(input.from, input.to)) {
    if (holidays.has(date)) continue;
    if (doctor.maxDailyBookings !== null && (perDay.get(date) ?? 0) >= doctor.maxDailyBookings) {
      continue;
    }
    const weekday = isoWeekday(date);
    const dayBreaks = input.breaks.filter((b) => b.weekday === weekday);
    const ranges = input.workingHours
      .filter((r) => r.weekday === weekday)
      .sort((a, b) => a.startMinute - b.startMinute);

    for (const range of ranges) {
      for (
        let start = range.startMinute;
        start + doctor.slotMinutes <= range.endMinute;
        start += doctor.slotMinutes
      ) {
        const end = start + doctor.slotMinutes;
        if (dayBreaks.some((b) => start < b.endMinute && b.startMinute < end)) continue;

        // Minute 1440 means midnight at the end of the day.
        const slot = {
          startsAt: localToUtc(date, start, timeZone),
          endsAt:
            end === 1440
              ? localToUtc(addDays(date, 1), 0, timeZone)
              : localToUtc(date, end, timeZone),
        };
        if (slot.startsAt < earliest || slot.startsAt > latest) continue;
        if (input.timeBlocks.some((b) => overlaps(slot, b))) continue;
        if (input.appointments.some((a) => overlaps(slot, a))) continue;
        slots.push(slot);
      }
    }
  }

  return slots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** True if `startsAt` is exactly one of the offered slots (used to validate holds). */
export function findSlot(input: AvailabilityInput, startsAt: Date): Slot | undefined {
  return computeSlots(input).find((s) => s.startsAt.getTime() === startsAt.getTime());
}
