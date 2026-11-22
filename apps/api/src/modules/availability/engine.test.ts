import { describe, expect, it } from 'vitest';

import { computeSlots, type AvailabilityInput } from './engine';

const KIGALI = 'Africa/Kigali'; // UTC+2, no DST
const MON_TO_FRI = [1, 2, 3, 4, 5];

/** The brief's example doctor: Mon–Fri 08:00–17:00, lunch 12:00–13:00, 30-min slots, cap 15, 2 h notice. */
function input(overrides: Partial<AvailabilityInput> = {}): AvailabilityInput {
  return {
    timeZone: KIGALI,
    from: '2030-03-11', // Monday
    to: '2030-03-11',
    now: new Date('2030-03-01T00:00:00Z'),
    doctor: { slotMinutes: 30, minNoticeMinutes: 120, maxDailyBookings: 15, isBookable: true },
    horizonDays: 30,
    workingHours: MON_TO_FRI.map((weekday) => ({ weekday, startMinute: 480, endMinute: 1020 })),
    breaks: MON_TO_FRI.map((weekday) => ({ weekday, startMinute: 720, endMinute: 780 })),
    holidays: [],
    timeBlocks: [],
    appointments: [],
    ...overrides,
  };
}

const times = (slots: { startsAt: Date }[]) =>
  slots.map((s) => s.startsAt.toISOString().slice(11, 16));

describe('availability engine', () => {
  it('offers the brief example day: 16 slots, none during lunch, converted to UTC', () => {
    const slots = computeSlots(input());
    expect(slots).toHaveLength(16); // 08:00–12:00 (8) + 13:00–17:00 (8)
    // Kigali 08:00 is 06:00 UTC; lunch 12:00–13:00 local = 10:00–11:00 UTC is skipped.
    expect(times(slots).slice(0, 3)).toEqual(['06:00', '06:30', '07:00']);
    expect(times(slots)).not.toContain('10:00');
    expect(times(slots)).not.toContain('10:30');
    expect(times(slots).at(-1)).toBe('14:30'); // last slot 16:30–17:00 local
    const [first] = slots;
    expect(first && first.endsAt.getTime() - first.startsAt.getTime()).toBe(30 * 60_000);
  });

  it('offers nothing on a day the doctor does not work', () => {
    expect(computeSlots(input({ from: '2030-03-16', to: '2030-03-17' }))).toEqual([]); // Sat–Sun
  });

  it('offers nothing on a hospital holiday', () => {
    expect(computeSlots(input({ holidays: ['2030-03-11'] }))).toEqual([]);
  });

  it('respects minimum notice', () => {
    // Now = 09:15 local on that Monday; 2 h notice → first slot at 11:30 local (09:30 UTC).
    const slots = computeSlots(input({ now: new Date('2030-03-11T07:15:00Z') }));
    expect(times(slots)[0]).toBe('09:30');
  });

  it('respects the booking horizon', () => {
    const slots = computeSlots(input({ now: new Date('2030-03-01T00:00:00Z'), horizonDays: 5 }));
    expect(slots).toEqual([]); // 2030-03-11 is beyond 5 days
  });

  it('skips slots that overlap a time block', () => {
    const slots = computeSlots(
      input({
        timeBlocks: [
          { startsAt: new Date('2030-03-11T06:00:00Z'), endsAt: new Date('2030-03-11T07:15:00Z') },
        ],
      }),
    );
    // 08:00, 08:30, 09:00 local blocked (09:00–09:30 overlaps until 09:15).
    expect(times(slots)[0]).toBe('07:30');
  });

  it('skips booked slots but keeps adjacent ones', () => {
    const slots = computeSlots(
      input({
        appointments: [
          { startsAt: new Date('2030-03-11T06:30:00Z'), endsAt: new Date('2030-03-11T07:00:00Z') },
        ],
      }),
    );
    expect(times(slots).slice(0, 3)).toEqual(['06:00', '07:00', '07:30']);
  });

  it('stops offering a day once the daily cap is reached', () => {
    const booked = Array.from({ length: 3 }, (_, i) => ({
      startsAt: new Date(`2030-03-11T0${6 + i}:00:00Z`),
      endsAt: new Date(`2030-03-11T0${6 + i}:30:00Z`),
    }));
    const capped = { slotMinutes: 30, minNoticeMinutes: 0, maxDailyBookings: 3, isBookable: true };
    expect(computeSlots(input({ appointments: booked, doctor: capped }))).toEqual([]);
    expect(
      computeSlots(input({ appointments: booked, doctor: { ...capped, maxDailyBookings: null } })),
    ).toHaveLength(13);
  });

  it('counts the daily cap by local day, not UTC day', () => {
    // 01:00 local on Monday is 23:00 UTC on Sunday — it must count toward Monday.
    const lateNight = [
      { startsAt: new Date('2030-03-10T23:00:00Z'), endsAt: new Date('2030-03-10T23:30:00Z') },
    ];
    const doctor = { slotMinutes: 30, minNoticeMinutes: 0, maxDailyBookings: 1, isBookable: true };
    expect(computeSlots(input({ appointments: lateNight, doctor }))).toEqual([]);
  });

  it('supports split shifts and aligns slots to each range start', () => {
    const slots = computeSlots(
      input({
        workingHours: [
          { weekday: 1, startMinute: 480, endMinute: 560 }, // 08:00–09:20 → 08:00, 08:30 (09:00 doesn't fit)
          { weekday: 1, startMinute: 1050, endMinute: 1140 }, // 17:30–19:00
        ],
        breaks: [],
      }),
    );
    expect(times(slots)).toEqual(['06:00', '06:30', '15:30', '16:00', '16:30']);
  });

  it('offers nothing for a doctor who is not bookable', () => {
    const doctor = {
      slotMinutes: 30,
      minNoticeMinutes: 0,
      maxDailyBookings: null,
      isBookable: false,
    };
    expect(computeSlots(input({ doctor }))).toEqual([]);
  });

  it('handles a daylight-saving change (America/New_York, 2030-03-10)', () => {
    // Clocks jump 02:00 → 03:00 on Sunday. The same 09:00 local slot is a different UTC instant:
    // Saturday is EST (UTC−5) → 14:00Z; Sunday is EDT (UTC−4) → 13:00Z.
    const everyDay = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      startMinute: 540,
      endMinute: 570,
    }));
    const slots = computeSlots(
      input({
        timeZone: 'America/New_York',
        from: '2030-03-09',
        to: '2030-03-10',
        workingHours: everyDay,
        breaks: [],
      }),
    );
    expect(slots.map((s) => s.startsAt.toISOString())).toEqual([
      '2030-03-09T14:00:00.000Z',
      '2030-03-10T13:00:00.000Z',
    ]);
  });

  it('is deterministic', () => {
    expect(computeSlots(input())).toEqual(computeSlots(input()));
  });
});
