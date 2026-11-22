import { describe, expect, it } from 'vitest';

import {
  addDays,
  localDateOf,
  localDayBoundsUtc,
  localInputToUtcIso,
  utcIsoToLocalInput,
} from './time';

describe('hospital-time conversion', () => {
  it('converts Kigali local time (UTC+2) to UTC and back', () => {
    expect(localInputToUtcIso('2030-03-10T08:00', 'Africa/Kigali')).toBe(
      '2030-03-10T06:00:00.000Z',
    );
    expect(utcIsoToLocalInput('2030-03-10T06:00:00.000Z', 'Africa/Kigali')).toBe(
      '2030-03-10T08:00',
    );
  });

  it('handles a date change across midnight', () => {
    expect(localInputToUtcIso('2030-03-10T01:00', 'Africa/Kigali')).toBe(
      '2030-03-09T23:00:00.000Z',
    );
  });
});

describe('hospital-local calendar days', () => {
  it('finds the local date of an instant near midnight', () => {
    // 23:30 UTC on the 9th is 01:30 on the 10th in Kigali.
    expect(localDateOf('2030-03-09T23:30:00.000Z', 'Africa/Kigali')).toBe('2030-03-10');
    expect(localDateOf('2030-03-09T21:30:00.000Z', 'Africa/Kigali')).toBe('2030-03-09');
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2030-12-31', 1)).toBe('2031-01-01');
    expect(addDays('2030-03-01', -1)).toBe('2030-02-28');
  });

  it('gives the UTC bounds of a local day', () => {
    expect(localDayBoundsUtc('2030-03-10', 'Africa/Kigali')).toEqual({
      from: '2030-03-09T22:00:00.000Z',
      to: '2030-03-10T22:00:00.000Z',
    });
  });
});
