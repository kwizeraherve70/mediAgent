import { describe, expect, it } from 'vitest';

import { localInputToUtcIso, utcIsoToLocalInput } from './time';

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
