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
