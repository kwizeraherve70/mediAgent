import { TZDate } from '@date-fns/tz';

/** "2030-03-10T08:00" typed in the hospital's timezone → UTC ISO string. */
export function localInputToUtcIso(value: string, timeZone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error(`Invalid datetime-local value: ${value}`);
  const [, y, mo, d, h, mi] = match.map(Number) as [number, number, number, number, number, number];
  // TZDate.toISOString() keeps the zone offset; normalise to UTC "Z" so values compare as strings.
  return new Date(new TZDate(y, mo - 1, d, h, mi, timeZone).getTime()).toISOString();
}

/** UTC ISO → "2030-03-10T08:00" in the hospital's timezone (for datetime-local inputs). */
export function utcIsoToLocalInput(iso: string, timeZone: string): string {
  const date = new TZDate(new Date(iso).getTime(), timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The hospital-local calendar date ("YYYY-MM-DD") of a UTC instant. */
export function localDateOf(instant: Date | string, timeZone: string): string {
  const date = new TZDate(new Date(instant).getTime(), timeZone);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Calendar arithmetic on "YYYY-MM-DD" strings (no timezone involved). */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** UTC bounds of a hospital-local day: [start, end) as ISO strings, for list queries. */
export function localDayBoundsUtc(isoDate: string, timeZone: string): { from: string; to: string } {
  return {
    from: localInputToUtcIso(`${isoDate}T00:00`, timeZone),
    to: localInputToUtcIso(`${addDays(isoDate, 1)}T00:00`, timeZone),
  };
}
