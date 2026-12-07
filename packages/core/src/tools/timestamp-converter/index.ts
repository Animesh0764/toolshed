import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatInZone, formatRelative, isValidTimeZone, zonedToUtc } from "../../lib/time";

type Unit = "s" | "ms" | "us" | "ns";
const UNIT_NAMES: Record<Unit, string> = { s: "seconds", ms: "milliseconds", us: "microseconds", ns: "nanoseconds" };

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

interface Parsed {
  ms: number;
  detected: string;
  /** Sub-millisecond digits lost by Date (µs/ns input). */
  extra?: string;
  notes: string[];
}

function parse(raw: string, unit: "auto" | Unit, inputTz: string, now: Date): Parsed {
  const s = raw.trim();
  if (!s)
    throw new ToolError("empty_input", "Input is empty.", {
      hint: "Paste a Unix timestamp (1733990400) or a date (2026-12-10T09:00:00Z).",
    });
  if (/^now$/i.test(s)) return { ms: now.getTime(), detected: "now", notes: [] };

  const num = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s.replace(/[_,](?=\d{3})/g, ""));
  if (num) {
    const [, sign, int, frac] = num as unknown as [string, string, string, string | undefined];
    let u: Unit;
    if (unit !== "auto") u = unit;
    else if (frac !== undefined || int.length <= 11) u = "s";
    else if (int.length <= 14) u = "ms";
    else if (int.length <= 17) u = "us";
    else u = "ns";
    const n = BigInt(sign + int);
    const notes: string[] = [];
    let ms: number;
    let extra: string | undefined;
    if (u === "s") ms = Number(n) * 1000 + (frac ? Math.round(Number(`0.${frac}`) * 1000) * (sign ? -1 : 1) : 0);
    else if (u === "ms") ms = Number(n);
    else {
      const div = u === "us" ? 1000n : 1_000_000n;
      ms = Number(n / div);
      const rem = (n < 0n ? -n : n) % div;
      if (rem) extra = rem.toString().padStart(u === "us" ? 3 : 6, "0");
    }
    if (unit === "auto" && int.length > 11 && int.length <= 14 && frac === undefined)
      notes.push("Read as milliseconds because it has 12–14 digits. Set the unit if it's something else.");
    return { ms, detected: `Unix ${UNIT_NAMES[u]}`, ...(extra ? { extra } : {}), notes };
  }

  const iso = ISO.exec(s);
  if (iso) {
    const [, y, mo, d, h = "0", mi = "0", se = "0", f = "", zone] = iso;
    const fracMs = f ? Number(`0.${f}`) * 1000 : 0;
    const wall = Date.UTC(+(y as string), +(mo as string) - 1, +(d as string), +h, +mi, +se) + Math.floor(fracMs);
    const check = new Date(wall);
    if (check.getUTCMonth() !== +(mo as string) - 1 || check.getUTCDate() !== +(d as string) || +h > 23 || +mi > 59 || +se > 60)
      throw new ToolError("invalid_date", `"${s}" isn't a real date or time.`, { hint: "Check the month, day and time values." });
    const notes: string[] = [];
    if (zone) {
      const z = zone.toUpperCase();
      const off = z === "Z" ? 0 : (z[0] === "-" ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(-2))) * 60_000;
      return { ms: wall - off, detected: "ISO 8601 with offset", notes };
    }
    const r = zonedToUtc(wall, inputTz);
    if (r.note) notes.push(r.note);
    if (!iso[4]) notes.push(`A date without a time means midnight in ${inputTz}.`);
    return { ms: r.ms, detected: `Local date-time, read in ${inputTz}`, notes };
  }

  // RFC 2822 / HTTP dates ("Thu, 10 Dec 2026 00:00:00 GMT", "10 Dec 2026 05:30:00 +0530").
  if (/^(?:[A-Za-z]{3},\s*)?\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\s+\d{2}:\d{2}(?::\d{2})?\s*(?:GMT|UTC|UT|Z|[+-]\d{4})$/.test(s)) {
    const ms = Date.parse(s);
    if (!Number.isNaN(ms)) return { ms, detected: "RFC 2822 / HTTP date", notes: [] };
  }

  throw new ToolError("unrecognized", "Couldn't read this as a timestamp or date.", {
    hint: "Use Unix time (1733990400, 1733990400123), ISO 8601 (2026-12-10T09:00:00+05:30) or an HTTP date (Thu, 10 Dec 2026 00:00:00 GMT).",
  });
}

export default defineTool({
  id: "timestamp-converter",
  name: "Unix Timestamp Converter",
  short: "Convert Unix timestamps (s, ms, µs, ns) to dates in any timezone, and back again.",
  category: "encoding",
  keywords: [
    "unix timestamp converter",
    "epoch converter",
    "timestamp to date",
    "date to unix timestamp",
    "milliseconds to date",
    "epoch to ist",
    "iso 8601 converter",
  ],
  aliases: ["timestamp", "epoch", "unix", "ts"],
  runtime: "pure",
  input: z.object({
    value: z
      .string()
      .describe("Unix timestamp or date")
      .meta({ widget: "text", placeholder: "1733990400 · 2026-12-10T09:00:00+05:30 · now" }),
    unit: z.enum(["auto", "s", "ms", "us", "ns"]).default("auto").describe("Unit of a numeric timestamp"),
    inputTimezone: z.string().default("UTC").describe("Timezone for dates without an offset (IANA name)"),
    timezones: z
      .array(z.string())
      .default(["UTC", "Asia/Kolkata", "America/New_York"])
      .describe("Show the time in these timezones"),
  }),
  output: z.object({
    summary: z.string(),
    detected: z.string(),
    unixSeconds: z.number(),
    unixMilliseconds: z.number(),
    iso: z.string(),
    rfc2822: z.string(),
    relative: z.string(),
    zones: z.array(z.object({ timezone: z.string(), time: z.string() })),
    warnings: z.array(z.string()),
  }),
  primary: "value",
  async run({ value, unit, inputTimezone, timezones }, ctx) {
    for (const tz of [inputTimezone, ...timezones])
      if (!isValidTimeZone(tz))
        throw new ToolError("bad_timezone", `Unknown timezone "${tz}".`, {
          hint: "Use an IANA name such as UTC, Asia/Kolkata or America/New_York.",
        });
    const now = ctx.now();
    const p = parse(value, unit, inputTimezone, now);
    const d = new Date(p.ms);
    if (Number.isNaN(d.getTime()))
      throw new ToolError("out_of_range", "That timestamp is outside the range a date can represent (±275,000 years).", {
        hint: "Check the unit: a nanosecond value read as seconds is far out of range.",
      });
    const warnings = [...p.notes];
    const year = d.getUTCFullYear();
    if (year < 1971 && p.detected.startsWith("Unix") && p.ms > 0)
      warnings.push("This is very close to 1970. If you expected a recent date, the value may be in a larger unit or truncated.");
    if (year > 2200 && p.detected.startsWith("Unix"))
      warnings.push(`Year ${year}: if you expected a recent date, try a smaller unit.`);
    if (p.ms > 2_147_483_647_000 && year < 2200)
      warnings.push("After 2038-01-19 03:14:07 UTC. Signed 32-bit Unix time (older C, MySQL TIMESTAMP) can't store this.");

    const iso = d.toISOString().replace(".000Z", "Z");
    const isoFull = p.extra ? iso.replace(/(\.\d{3})?Z$/, (_m, f) => `${f ?? ".000"}${p.extra}Z`) : iso;
    const relative = formatRelative(d, now);
    return {
      summary: `${isoFull} · ${relative} · ${p.detected}`,
      detected: p.detected,
      unixSeconds: Math.floor(p.ms / 1000),
      unixMilliseconds: p.ms,
      iso: isoFull,
      rfc2822: d.toUTCString(),
      relative,
      zones: timezones.map((timezone) => ({ timezone, time: formatInZone(d, timezone) })),
      warnings,
    };
  },
  examples: [
    {
      name: "Unix seconds",
      input: { value: "1796860800" },
      expect: {
        summary: "2026-12-10T00:00:00Z · now · Unix seconds",
        detected: "Unix seconds",
        unixSeconds: 1796860800,
        unixMilliseconds: 1796860800000,
        iso: "2026-12-10T00:00:00Z",
        rfc2822: "Thu, 10 Dec 2026 00:00:00 GMT",
        relative: "now",
        zones: [
          { timezone: "UTC", time: "2026-12-10 00:00:00 (Thu) +00:00" },
          { timezone: "Asia/Kolkata", time: "2026-12-10 05:30:00 (Thu) +05:30" },
          { timezone: "America/New_York", time: "2026-12-09 19:00:00 (Wed) -05:00" },
        ],
        warnings: [],
      },
    },
    {
      name: "Milliseconds (JavaScript Date.now())",
      input: { value: "1796817600123" },
      expect: {
        summary: "2026-12-09T12:00:00.123Z · 11h 59m ago · Unix milliseconds",
        detected: "Unix milliseconds",
        unixSeconds: 1796817600,
        unixMilliseconds: 1796817600123,
        iso: "2026-12-09T12:00:00.123Z",
        rfc2822: "Wed, 09 Dec 2026 12:00:00 GMT",
        relative: "11h 59m ago",
        zones: [
          { timezone: "UTC", time: "2026-12-09 12:00:00 (Wed) +00:00" },
          { timezone: "Asia/Kolkata", time: "2026-12-09 17:30:00 (Wed) +05:30" },
          { timezone: "America/New_York", time: "2026-12-09 07:00:00 (Wed) -05:00" },
        ],
        warnings: ["Read as milliseconds because it has 12–14 digits. Set the unit if it's something else."],
      },
    },
    {
      name: "IST wall time to Unix",
      input: { value: "2026-12-10 09:30", inputTimezone: "Asia/Kolkata", timezones: ["UTC"] },
      expect: {
        summary: "2026-12-10T04:00:00Z · in 4h · Local date-time, read in Asia/Kolkata",
        detected: "Local date-time, read in Asia/Kolkata",
        unixSeconds: 1796875200,
        unixMilliseconds: 1796875200000,
        iso: "2026-12-10T04:00:00Z",
        rfc2822: "Thu, 10 Dec 2026 04:00:00 GMT",
        relative: "in 4h",
        zones: [{ timezone: "UTC", time: "2026-12-10 04:00:00 (Thu) +00:00" }],
        warnings: [],
      },
    },
  ],
  related: ["cron-explainer", "jwt-decoder", "number-base", "timezone-converter"],
  seo: {
    title: "Unix Timestamp Converter — epoch to date in any timezone",
    description:
      "Convert Unix timestamps in seconds, milliseconds, microseconds or nanoseconds to ISO dates in UTC, IST or any timezone, and convert dates back to epoch time.",
    intro:
      "Paste a Unix timestamp or a date. The unit is detected from the number of digits, and you get ISO 8601, an HTTP date, relative time and the local time in each timezone you choose.",
    body: `## What this tool does

A Unix timestamp counts the time since 1970-01-01 00:00:00 UTC (the Unix epoch). Different systems count in different units: \`date +%s\`, PostgreSQL's \`extract(epoch …)\`, JWT \`exp\` claims and most APIs use **seconds**; JavaScript's \`Date.now()\` and Java's \`System.currentTimeMillis()\` use **milliseconds**; Python's \`time.time_ns()\`, Go's \`UnixNano()\` and many tracing systems use **nanoseconds**. Mixing them up is why a date shows up in 1970 or in the year 56,000.

The converter reads the unit from the number of digits (up to 11 digits is seconds, 12–14 milliseconds, 15–17 microseconds, 18–19 nanoseconds) and tells you which it chose. You can set the unit explicitly when the guess is wrong, for example for very old dates in milliseconds.

## Dates back to Unix time

Paste an ISO 8601 date such as \`2026-12-10T09:00:00+05:30\` or \`2026-12-10T03:30:00Z\`, or an HTTP / RFC 2822 date such as \`Thu, 10 Dec 2026 00:00:00 GMT\`, and you get the Unix time in seconds and milliseconds. A date **without an offset** is ambiguous, so it's read in the **input timezone** you set. That makes it easy to answer "what's the epoch for 9:30 IST tomorrow?". Daylight saving time is handled: a wall-clock time that doesn't exist because the clocks jump forward is reported and moved forward.

## Output

- **ISO 8601 in UTC**, with microsecond or nanosecond digits kept when the input had them (JavaScript dates only store milliseconds, so the extra digits are carried separately rather than lost).
- **RFC 2822 / HTTP date**, the format used in \`Date\`, \`Expires\` and \`Last-Modified\` headers.
- **Relative time**, such as "in 4h" or "3d 2h ago".
- **Local time in each timezone**, with the weekday and UTC offset. The default list is UTC, IST and New York; add any IANA zone name.

## Warnings

The tool flags results that are probably a unit mistake (a date in 1970, or after 2200) and timestamps after 2038-01-19 03:14:07 UTC, which overflow signed 32-bit Unix time still used by some C code and MySQL's \`TIMESTAMP\` type.

## From the terminal

\`toolshed ts 1733990400\` converts a timestamp, and \`toolshed ts now --timezones Asia/Kolkata\` prints the current time. Use \`--json\` to get every field for a script.`,
    faq: [
      {
        q: "Is my timestamp in seconds or milliseconds?",
        a: "Count the digits. A current date is 10 digits in seconds and 13 digits in milliseconds. 16 digits is microseconds and 19 is nanoseconds. The converter detects this automatically and tells you which unit it used.",
      },
      {
        q: "Does a Unix timestamp have a timezone?",
        a: "No. It's always the number of seconds since 1970-01-01T00:00:00Z, the same everywhere. Timezones only matter when you display it as a local date or convert a local date to it.",
      },
      {
        q: "What is the year 2038 problem?",
        a: "Signed 32-bit integers can count seconds only up to 2147483647, which is 2038-01-19 03:14:07 UTC. Systems that store Unix time in 32 bits overflow after that. 64-bit time doesn't have this limit.",
      },
      {
        q: "How do leap seconds affect Unix time?",
        a: "They don't appear in it. Unix time assumes every day has exactly 86,400 seconds, so a leap second repeats or skips a value rather than being counted.",
      },
    ],
  },
  since: "2026-12-05",
});
