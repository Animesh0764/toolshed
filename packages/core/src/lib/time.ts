const UNITS: [string, number][] = [
  ["y", 365 * 24 * 3600],
  ["d", 24 * 3600],
  ["h", 3600],
  ["m", 60],
  ["s", 1],
];

/** "3h 12m" style duration from seconds (two most significant units). */
export function formatDuration(totalSeconds: number): string {
  let s = Math.floor(Math.abs(totalSeconds));
  if (s === 0) return "0s";
  const parts: string[] = [];
  for (const [label, size] of UNITS) {
    if (s >= size) {
      parts.push(`${Math.floor(s / size)}${label}`);
      s %= size;
    }
    if (parts.length === 2) break;
  }
  return parts.join(" ");
}

/** "in 3h 12m" / "3h 12m ago" relative to `now`. */
export function formatRelative(target: Date, now: Date): string {
  const diff = (target.getTime() - now.getTime()) / 1000;
  if (Math.abs(diff) < 1) return "now";
  const d = formatDuration(diff);
  return diff > 0 ? `in ${d}` : `${d} ago`;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "2026-12-10 09:00:00 (Thu) +05:30" — stable, sortable, locale-independent. */
export function formatInZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const offset = get("timeZoneName").replace("GMT", "") || "+00:00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")} (${get("weekday")}) ${offset}`;
}

/** Offset of `tz` from UTC at instant `ms`, in ms. */
export function tzOffset(ms: number, tz: string): number {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - Math.floor(ms / 1000) * 1000;
}

/**
 * Wall-clock time in `tz` → instant, DST-aware. In a fall-back overlap the earlier instant wins;
 * in a spring-forward gap the time is moved forward by the gap.
 */
export function zonedToUtc(wall: number, tz: string): { ms: number; note?: string } {
  const a = wall - tzOffset(wall, tz);
  const b = wall - tzOffset(a, tz);
  const c = wall - tzOffset(b, tz);
  const cands = [...new Set([a, b, c])];
  const exact = cands.filter((ms) => ms + tzOffset(ms, tz) === wall);
  if (exact.length) return { ms: Math.min(...exact) };
  return {
    ms: Math.max(...cands),
    note: `That wall-clock time doesn't exist in ${tz} (the clocks skip it for daylight saving), so it was moved forward.`,
  };
}
