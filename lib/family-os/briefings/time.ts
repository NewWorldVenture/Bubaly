// lib/family-os/briefings/time.ts — the family's day, read in the family's zone.
//
// The same rule lib/time/zoned.ts (`dayKeyIn`) and lib/briefing/build.ts
// (`dayKeyInZone`) follow: a day is the civil date ON THE FAMILY'S CLOCK, read
// with Intl in that zone — never `getUTCDate`, never the host's `setHours`.
// Repeated here, small and pure, so the briefing modules carry no runtime
// import; tests/family-os-briefings.test.ts pins it to `dayKeyIn`.
//
// Day arithmetic is on civil keys (`YYYY-MM-DD` + n days via Date.UTC on the
// date alone), so a week that crosses a DST change still has seven days and
// 1:30 AM happens twice on the fall-back Sunday without moving either onto
// Monday.

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

const keyFormatters = new Map<string, Intl.DateTimeFormat>();

function keyFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = keyFormatters.get(timeZone);
  if (!f) {
    // Parts, not a formatted string: the locale only names the fields.
    f = new Intl.DateTimeFormat('en', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', calendar: 'gregory', numberingSystem: 'latn',
    });
    keyFormatters.set(timeZone, f);
  }
  return f;
}

/** Whether Intl accepts `timeZone`. */
export function isUsableTimeZone(timeZone: string): boolean {
  try {
    keyFormatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Parse an ISO instant; null when it is not one. */
export function parseInstant(value: string | null | undefined): Date | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

/** Whether `value` is a civil `YYYY-MM-DD` that names a real date. */
export function isDayKey(value: string | null | undefined): value is string {
  if (typeof value !== 'string') return false;
  const m = DAY_KEY.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** The family-local civil date of an instant. */
export function dayKeyAt(instant: Date, timeZone: string): string {
  const parts = keyFormatter(timeZone).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** `dayKey` plus `n` civil days. */
export function addDays(dayKey: string, n: number): string {
  const m = DAY_KEY.exec(dayKey);
  if (!m) throw new Error('Not a day key');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n));
  return d.toISOString().slice(0, 10);
}

/** Whole civil days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const a = DAY_KEY.exec(from), b = DAY_KEY.exec(to);
  if (!a || !b) throw new Error('Not a day key');
  const ms = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3])) - Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  return Math.round(ms / 86_400_000);
}

/**
 * The family-local day a stored value falls on: a civil `YYYY-MM-DD` is
 * already a day (a date column is never shifted through UTC); an instant is
 * read in the family's zone.
 */
export function dayKeyOfStored(value: string, timeZone: string): string | null {
  if (isDayKey(value)) return value;
  const instant = parseInstant(value);
  return instant ? dayKeyAt(instant, timeZone) : null;
}

/** The family-local weekday of a civil day, 0 = Sunday. */
export function weekdayOfDay(dayKey: string): number {
  return new Date(`${dayKey}T12:00:00Z`).getUTCDay();
}
