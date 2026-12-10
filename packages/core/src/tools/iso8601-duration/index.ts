import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

type Parts = { years: number; months: number; weeks: number; days: number; hours: number; minutes: number; seconds: number };
const KEYS: (keyof Parts)[] = ["years", "months", "weeks", "days", "hours", "minutes", "seconds"];
const ZERO: Parts = { years: 0, months: 0, weeks: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };

const ISO =
  /^([+-])?P(?!$)(?:(\d+(?:[.,]\d+)?)Y)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)W)?(?:(\d+(?:[.,]\d+)?)D)?(?:T(?=\d)(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/i;

/** "1h 30m", "90 min", "2 days 4 hours", "1:30:00". */
function parseHuman(s: string): Parts | null {
  const clock = /^(\d+):([0-5]?\d)(?::([0-5]?\d(?:\.\d+)?))?$/.exec(s);
  if (clock) return { ...ZERO, hours: Number(clock[1]), minutes: Number(clock[2]), seconds: Number(clock[3] ?? 0) };
  const re =
    /(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|mo|weeks?|wks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi;
  const p = { ...ZERO };
  let matched = "";
  for (const m of s.matchAll(re)) {
    const n = Number(m[1]);
    const u = (m[2] as string).toLowerCase();
    if (/^y/.test(u)) p.years += n;
    else if (/^mo/.test(u)) p.months += n;
    else if (/^w/.test(u)) p.weeks += n;
    else if (/^d/.test(u)) p.days += n;
    else if (/^h/.test(u)) p.hours += n;
    else if (/^m/.test(u)) p.minutes += n;
    else p.seconds += n;
    matched += m[0];
  }
  const rest = s.replace(re, "").replace(/[\s,]|and/gi, "");
  return matched && !rest ? p : null;
}

/** Seconds into days/hours/minutes/seconds only: years and months have no fixed length. */
function fromSeconds(total: number): Parts {
  let s = Math.abs(total);
  const days = Math.floor(s / 86400);
  s -= days * 86400;
  const hours = Math.floor(s / 3600);
  s -= hours * 3600;
  const minutes = Math.floor(s / 60);
  s = Number((s - minutes * 60).toFixed(9));
  return { ...ZERO, days, hours, minutes, seconds: s };
}

function toIso(p: Parts, neg: boolean): string {
  const date = `${p.years ? `${p.years}Y` : ""}${p.months ? `${p.months}M` : ""}${p.weeks ? `${p.weeks}W` : ""}${p.days ? `${p.days}D` : ""}`;
  const time = `${p.hours ? `${p.hours}H` : ""}${p.minutes ? `${p.minutes}M` : ""}${p.seconds ? `${p.seconds}S` : ""}`;
  const body = date || time ? `${date}${time ? `T${time}` : ""}` : "T0S";
  return `${neg ? "-" : ""}P${body}`;
}

function human(p: Parts, neg: boolean): string {
  const parts = KEYS.filter((k) => p[k]).map((k) => `${p[k]} ${p[k] === 1 ? k.slice(0, -1) : k}`);
  if (!parts.length) return "0 seconds";
  const s = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] as string);
  return neg ? `minus ${s}` : s;
}

/** Calendar-aware addition in UTC: months clamp to the end of shorter months (Jan 31 + 1 month = Feb 28/29). */
function addTo(start: Date, p: Parts, sign: number): Date {
  const d = new Date(start.getTime());
  if (p.years || p.months) {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + sign * (p.years * 12 + p.months));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  const ms = ((p.weeks * 7 + p.days) * 86400 + p.hours * 3600 + p.minutes * 60 + p.seconds) * 1000;
  return new Date(d.getTime() + sign * ms);
}

export default defineTool({
  id: "iso8601-duration",
  name: "ISO 8601 Duration Converter",
  short: "Convert ISO 8601 durations like PT1H30M to seconds and plain English, and back.",
  category: "encoding",
  keywords: [
    "iso 8601 duration",
    "pt1h30m",
    "duration parser",
    "seconds to iso duration",
    "youtube duration",
    "xsd duration",
    "period format",
    "duration converter",
  ],
  aliases: ["duration", "iso-duration"],
  runtime: "pure",
  input: z.object({
    duration: z
      .string()
      .describe('ISO 8601 duration (PT1H30M), seconds (5400), or plain text ("1h 30m", "1:30:00")')
      .meta({ placeholder: "P1DT2H30M" }),
    start: z
      .string()
      .default("")
      .describe("Start date-time to add the duration to (ISO 8601; empty = now, in UTC)")
      .meta({ placeholder: "2026-01-31T09:00:00Z" }),
  }),
  output: z.object({
    summary: z.string(),
    iso: z.string().describe("Normalised ISO 8601 duration"),
    human: z.string(),
    totalSeconds: z.number().describe("Total length in seconds; years and months use 365 and 30 days"),
    exact: z.boolean().describe("False when years or months make the length depend on the start date"),
    parts: z.object({
      years: z.number(),
      months: z.number(),
      weeks: z.number(),
      days: z.number(),
      hours: z.number(),
      minutes: z.number(),
      seconds: z.number(),
    }),
    clock: z.string().describe("hh:mm:ss"),
    start: z.string(),
    end: z.string().describe("Start plus the duration, calendar-aware"),
    warnings: z.array(z.string()),
  }),
  primary: "duration",
  run({ duration, start }, ctx) {
    const raw = duration.trim();
    if (!raw) throw new ToolError("empty_input", "Input is empty.", { hint: "Try PT1H30M, P3D, 5400 or 1h 30m." });
    let parts: Parts;
    let neg = false;
    const warnings: string[] = [];
    const m = ISO.exec(raw);
    if (m) {
      neg = m[1] === "-";
      const vals = m.slice(2, 9).map((v) => (v ? Number(v.replace(",", ".")) : 0));
      parts = Object.fromEntries(KEYS.map((k, i) => [k, vals[i] as number])) as Parts;
      const fractional = vals.map((v, i) => (v % 1 ? i : -1)).filter((i) => i >= 0);
      const lastSet = vals.reduce((acc, v, i) => (v ? i : acc), -1);
      if (fractional.some((i) => i !== lastSet))
        warnings.push("ISO 8601 allows a decimal fraction only in the smallest unit given.");
      if (parts.weeks && KEYS.some((k) => k !== "weeks" && parts[k]))
        warnings.push(
          "Combining weeks with other units (P1W2D) is allowed by ISO 8601-2:2019 and JavaScript's Temporal, but not by ISO 8601-1 or XML Schema.",
        );
      if (m[0] !== m[0].toUpperCase()) warnings.push("Designators should be uppercase (PT1H, not pt1h).");
    } else if (/^[+-]?\d+(\.\d+)?$/.test(raw)) {
      neg = raw.startsWith("-");
      parts = fromSeconds(Number(raw));
    } else {
      const h = parseHuman(raw.replace(/^-/, ""));
      if (!h)
        throw new ToolError("bad_duration", `Couldn't read "${raw}" as a duration.`, {
          hint: "ISO 8601 durations start with P and put time after T: P1D, PT45M, P1DT12H, PT0.5S.",
        });
      neg = raw.startsWith("-");
      parts = h;
    }
    const exact = !parts.years && !parts.months;
    if (!exact)
      warnings.push(
        "Years and months vary in length; the total assumes 365-day years and 30-day months. The end date uses the real calendar.",
      );
    const totalSeconds =
      (neg ? -1 : 1) *
      Number(
        (
          parts.years * 365 * 86400 +
          parts.months * 30 * 86400 +
          parts.weeks * 7 * 86400 +
          parts.days * 86400 +
          parts.hours * 3600 +
          parts.minutes * 60 +
          parts.seconds
        ).toFixed(9),
      );
    let s0: Date;
    if (start.trim()) {
      s0 = new Date(start.trim());
      if (Number.isNaN(s0.getTime()))
        throw new ToolError("bad_start", `"${start}" isn't a valid date-time.`, {
          hint: "Use ISO 8601, such as 2026-01-31T09:00:00Z.",
        });
    } else s0 = ctx.now();
    const end = addTo(s0, parts, neg ? -1 : 1);
    if (Number.isNaN(end.getTime()))
      throw new ToolError("out_of_range", "The end date is out of range.", { hint: "Use a shorter duration." });
    const abs = Math.abs(totalSeconds);
    const hh = Math.floor(abs / 3600);
    const mm = Math.floor((abs % 3600) / 60);
    const ss = abs % 60;
    const clock = `${neg ? "-" : ""}${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${ss < 10 ? "0" : ""}${Number(ss.toFixed(3))}`;
    const iso = toIso(parts, neg);
    return {
      summary: `${iso} = ${human(parts, neg)} = ${totalSeconds.toLocaleString("en-US")} seconds${exact ? "" : " (approx.)"}`,
      iso,
      human: human(parts, neg),
      totalSeconds,
      exact,
      parts,
      clock,
      start: s0.toISOString(),
      end: end.toISOString(),
      warnings,
    };
  },
  examples: [
    {
      name: "A video length",
      input: { duration: "PT1H30M15S", start: "2026-12-10T09:00:00Z" },
      expect: {
        summary: "PT1H30M15S = 1 hour, 30 minutes and 15 seconds = 5,415 seconds",
        iso: "PT1H30M15S",
        human: "1 hour, 30 minutes and 15 seconds",
        totalSeconds: 5415,
        exact: true,
        parts: { years: 0, months: 0, weeks: 0, days: 0, hours: 1, minutes: 30, seconds: 15 },
        clock: "01:30:15",
        start: "2026-12-10T09:00:00.000Z",
        end: "2026-12-10T10:30:15.000Z",
        warnings: [],
      },
    },
    {
      name: "One month from January 31",
      input: { duration: "P1M", start: "2026-01-31T00:00:00Z" },
      expect: (o: unknown) =>
        (o as { end: string; exact: boolean }).end === "2026-02-28T00:00:00.000Z" && !(o as { exact: boolean }).exact,
    },
    {
      name: "Seconds to ISO",
      input: { duration: "93784" },
      expect: (o: unknown) => (o as { iso: string }).iso === "P1DT2H3M4S",
    },
  ],
  related: ["timestamp-converter", "cron-explainer", "timezone-converter", "log-timestamp-normalizer"],
  seo: {
    title: "ISO 8601 Duration Converter - PT1H30M to seconds",
    description:
      "Convert ISO 8601 durations such as PT1H30M or P1DT12H to seconds, hh:mm:ss and plain English, turn seconds back into ISO, and add a duration to a date.",
    intro:
      "Paste an ISO 8601 duration such as PT1H30M, a number of seconds or plain text like 1h 30m, and see it as ISO, seconds, hh:mm:ss and words, plus the date it ends on.",
    body: `## The format

An ISO 8601 duration starts with \`P\` (period), lists date units, then \`T\` and time units:

\`P\`[n\`Y\`][n\`M\`][n\`W\`][n\`D\`][\`T\`[n\`H\`][n\`M\`][n\`S\`]]

- \`P3D\` is 3 days; \`PT36H\` is 36 hours.
- \`P1M\` is one month but \`PT1M\` is one minute: the \`T\` decides which \`M\` you mean.
- \`PT0.5S\` is half a second. Only the smallest unit present may have a fraction, and a comma works as the decimal mark too.
- \`P2W\` is two weeks. ISO 8601-1 and XML Schema don't allow weeks mixed with other units; JavaScript's Temporal and ISO 8601-2 do.
- A leading minus, as in \`-PT15M\`, is a negative duration (ISO 8601-2 and Temporal).

You'll meet these durations in the YouTube Data API (\`contentDetails.duration\`), schema.org (\`cookTime\`, \`duration\`), XML Schema's \`xs:duration\`, Java's \`java.time.Duration\` and \`Period\`, .NET's \`XmlConvert\`, Azure and AWS configuration, and HTML's \`<time datetime>\`.

## Why months and years aren't exact

Days, hours, minutes and seconds have fixed lengths in UTC. Months and years don't: a month is 28 to 31 days. So the total in seconds assumes 365-day years and 30-day months, and the tool marks it as approximate. The end date, though, uses the real calendar: one month after 31 January is 28 February (29 in a leap year), the same rule Java, Temporal and most date libraries apply. Date arithmetic is done in UTC; days are 24 hours, so a duration that crosses a daylight-saving change in your local time zone can end an hour off in local time.

## Other input

Plain seconds are converted to days, hours, minutes and seconds, never to months or years, because those would be ambiguous. Human text such as "2 days 4 hours", "90 min", "1h 30m" and clock times like "1:30:00" are accepted as well, so you can produce the ISO form for an API.`,
    faq: [
      {
        q: "What does PT1H30M mean?",
        a: "One hour and thirty minutes. P marks a duration, T starts the time part, and H and M are hours and minutes. It's 5,400 seconds.",
      },
      {
        q: "What is the difference between P1M and PT1M?",
        a: "P1M is one month, because M before the T is months. PT1M is one minute, because M after the T is minutes.",
      },
      {
        q: "How do I parse a YouTube video duration?",
        a: "The YouTube Data API returns contentDetails.duration in ISO 8601, such as PT4M13S. Paste it here for seconds and hh:mm:ss, or use the CLI in scripts: npx toolshed-cli duration PT4M13S --json.",
      },
    ],
  },
  since: "2026-12-10",
});
