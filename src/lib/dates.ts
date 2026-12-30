/**
 * Calendar-day helpers for the campaign, which runs on India Standard Time (UTC+05:30, no DST).
 * Days are represented as "YYYY-MM-DD" strings so grouping and comparison stay timezone-safe.
 */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The IST calendar day of an instant. */
export function istDay(at: Date = new Date()): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function isValidDay(day: string): boolean {
  if (!DAY_RE.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The instant at which an IST calendar day starts (00:00 IST). */
export function istDayStart(day: string): Date {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() - IST_OFFSET_MS);
}

/** Inclusive list of days from `from` to `to`. */
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function formatDay(day: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { ...opts, timeZone: "UTC" });
}

/** Current IST hour (0-23). */
export function istHour(now = new Date()): number {
  return new Date(now.getTime() + 5.5 * 3600_000).getUTCHours();
}

/** "7-23" -> allowed from 07:00 to 22:59 IST. Empty/invalid = always. */
export function withinActiveHours(spec = "7-23", now = new Date()): boolean {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(spec.trim());
  if (!m) return true;
  const [from, to] = [Number(m[1]), Number(m[2])];
  const h = istHour(now);
  return from <= to ? h >= from && h < to : h >= from || h < to;
}
