import { describe, expect, it } from 'vitest';

import { findOverlap, isWithin, minutesToTime, timeToMinutes } from './time-ranges';

describe('time ranges', () => {
  it('finds overlaps only on the same weekday', () => {
    expect(
      findOverlap([
        { weekday: 1, startMinute: 480, endMinute: 720 },
        { weekday: 2, startMinute: 600, endMinute: 700 },
      ]),
    ).toBeNull();
    expect(
      findOverlap([
        { weekday: 1, startMinute: 480, endMinute: 720 },
        { weekday: 1, startMinute: 700, endMinute: 900 },
      ]),
    ).not.toBeNull();
  });

  it('treats touching ranges as not overlapping', () => {
    expect(
      findOverlap([
        { weekday: 1, startMinute: 480, endMinute: 720 },
        { weekday: 1, startMinute: 720, endMinute: 900 },
      ]),
    ).toBeNull();
  });

  it('checks containment', () => {
    const work = [{ weekday: 1, startMinute: 480, endMinute: 1020 }];
    expect(isWithin({ weekday: 1, startMinute: 720, endMinute: 780 }, work)).toBe(true);
    expect(isWithin({ weekday: 1, startMinute: 1000, endMinute: 1080 }, work)).toBe(false);
    expect(isWithin({ weekday: 2, startMinute: 720, endMinute: 780 }, work)).toBe(false);
  });

  it('converts between minutes and HH:MM', () => {
    expect(minutesToTime(510)).toBe('08:30');
    expect(timeToMinutes('08:30')).toBe(510);
    expect(timeToMinutes('24:00')).toBe(1440);
    expect(timeToMinutes('25:00')).toBeNull();
    expect(timeToMinutes('8:30')).toBeNull();
  });
});
