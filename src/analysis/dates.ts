/**
 * Calendar-day arithmetic on `YYYY-MM-DD` strings.
 *
 * Cycle data is about calendar days in the person's own time zone, not instants,
 * so everything here works on plain dates anchored at UTC midnight. That keeps
 * results independent of the machine's time zone and of DST changes.
 */

export type Day = string;

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export function isDay(value: string): value is Day {
  const m = DAY_RE.exec(value);
  if (!m) return false;
  const [, y, mo, d] = m;
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  return (
    date.getUTCFullYear() === Number(y) &&
    date.getUTCMonth() === Number(mo) - 1 &&
    date.getUTCDate() === Number(d)
  );
}

function toEpochDay(day: Day): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / MS_PER_DAY);
}

function fromEpochDay(epochDay: number): Day {
  return new Date(epochDay * MS_PER_DAY).toISOString().slice(0, 10);
}

/** `b - a` in whole days. */
export function diffDays(a: Day, b: Day): number {
  return toEpochDay(b) - toEpochDay(a);
}

export function addDays(day: Day, n: number): Day {
  return fromEpochDay(toEpochDay(day) + n);
}

export function minDay(a: Day, b: Day): Day {
  return a <= b ? a : b;
}

export function maxDay(a: Day, b: Day): Day {
  return a >= b ? a : b;
}

/** Today's calendar date in the machine's local time zone. */
export function localToday(now: Date = new Date()): Day {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Reads the date formats seen in Flo exports and returns the calendar day,
 * or null when the value is not a date:
 *
 * - `2018-10-22`
 * - `2018-10-22 00:00:00.0` (Java `Timestamp.toString()`)
 * - `2018-10-22T00:00:00Z` / with offset — the calendar day as written, not
 *   shifted to UTC, because Flo writes the person's own day there
 * - epoch seconds or milliseconds (number), between 1990 and 2100
 */
export function parseFloDay(value: unknown): Day | null {
  if (typeof value === "number") {
    // Epoch seconds or milliseconds, within a plausible range (1990–2100).
    const ms = value < 1e11 ? value * 1000 : value;
    if (!Number.isFinite(ms) || ms < 631_152_000_000 || ms > 4_102_444_800_000) return null;
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (typeof value !== "string") return null;
  const head = value.trim().slice(0, 10);
  return isDay(head) ? head : null;
}
