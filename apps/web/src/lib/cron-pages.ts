import cron from "../content/cron.json";

export interface CronEntry {
  slug: string;
  expression: string;
  title: string;
  family: string;
}

export const CRON: CronEntry[] = cron;

export const CRON_FAMILIES: { id: string; name: string }[] = [
  { id: "minutes", name: "Every few minutes" },
  { id: "hours", name: "Hourly" },
  { id: "daily", name: "Daily" },
  { id: "weekdays", name: "Weekdays and weekends" },
  { id: "weekly", name: "Weekly" },
  { id: "monthly", name: "Monthly and yearly" },
  { id: "jobs", name: "Common jobs" },
  { id: "macros", name: "Macros (@daily, @hourly…)" },
  { id: "seconds", name: "With seconds (6 fields)" },
];

/** Lower-case the first letter unless it starts an acronym or a macro. */
export const lcFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0]?.toLowerCase() + s.slice(1) : s);

/** Search-friendly <title> base, ≤ 60 characters with the site suffix when possible. */
export function cronTitle(e: CronEntry): string {
  const full = `Cron ${lcFirst(e.title)}: ${e.expression}`;
  if (full.length <= 50) return full;
  const short = `Cron ${lcFirst(e.title.replace(/\s*\(.*\)\??$/, ""))}`;
  return short.length <= 60 ? short : short.slice(0, 59).replace(/\s+\S*$/, "");
}

/** Same family first, then neighbours, without the page itself. */
export function similar(e: CronEntry, n = 8): CronEntry[] {
  const same = CRON.filter((x) => x.family === e.family && x.slug !== e.slug && x.expression !== e.expression);
  const idx = same.findIndex((x) => CRON.indexOf(x) > CRON.indexOf(e));
  const ordered = idx < 0 ? same : [...same.slice(idx), ...same.slice(0, idx)];
  return ordered.slice(0, n);
}
