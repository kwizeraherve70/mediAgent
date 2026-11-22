/** Pure helpers for weekly schedules. Minutes are since local midnight (0–1440). */

export interface WeekdayRange {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

/** Returns the first pair of ranges on the same weekday that overlap, or null. */
export function findOverlap<T extends WeekdayRange>(ranges: readonly T[]): [T, T] | null {
  const sorted = [...ranges].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
  for (let i = 1; i < sorted.length; i++) {
    const previous = sorted[i - 1];
    const current = sorted[i];
    if (
      previous &&
      current &&
      previous.weekday === current.weekday &&
      current.startMinute < previous.endMinute
    ) {
      return [previous, current];
    }
  }
  return null;
}

/** True if `inner` lies completely inside one of `outer` on the same weekday. */
export function isWithin(inner: WeekdayRange, outer: readonly WeekdayRange[]): boolean {
  return outer.some(
    (range) =>
      range.weekday === inner.weekday &&
      range.startMinute <= inner.startMinute &&
      inner.endMinute <= range.endMinute,
  );
}

/** 510 → "08:30" */
export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "08:30" → 510. "24:00" → 1440. Returns null for invalid input. */
export function timeToMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return Number(match[2]) < 60 && minutes <= 1440 ? minutes : null;
}
