import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { isValidTimeZone, tzOffset, zonedToUtc } from "../../lib/time";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const mon = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;

interface Parsed {
  /** Wall-clock fields. */
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  /** Fraction digits as written ("123", "123456"), without the dot. */
  frac: string;
  /** Offset in minutes if the timestamp carries one; undefined = naive. */
  offset?: number;
}

type Format = { name: string; re: RegExp; parse: (m: RegExpExecArray, year: number) => Parsed | null };

const N = (m: RegExpExecArray, i: number) => Number(m[i] ?? 0);
const off = (sign: string, hh: string, mm: string) => (sign === "-" ? -1 : 1) * (Number(hh) * 60 + Number(mm || 0));
const zone = (z: string | undefined): number | undefined => {
  if (!z) return undefined;
  if (/^(z|utc|gmt)$/i.test(z)) return 0;
  const m = /^([+-])(\d{2}):?(\d{2})?$/.exec(z);
  return m ? off(m[1] as string, m[2] as string, m[3] ?? "0") : undefined;
};

/** Ordered most-specific first; each regex finds the first timestamp in a line. */
const FORMATS: Format[] = [
  {
    name: "ISO 8601 / RFC 3339",
    re: /\b(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?(?:\s?(Z|UTC|GMT|[+-]\d{2}:?\d{2})\b)?/i,
    parse: (m) => ({
      y: N(m, 1),
      mo: N(m, 2),
      d: N(m, 3),
      h: N(m, 4),
      mi: N(m, 5),
      s: N(m, 6),
      frac: m[7] ?? "",
      offset: zone(m[8]),
    }),
  },
  {
    name: "Apache / nginx access log",
    re: /\[(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))? ([+-]\d{4})\]/,
    parse: (m) => ({
      y: N(m, 3),
      mo: mon(m[2] ?? ""),
      d: N(m, 1),
      h: N(m, 4),
      mi: N(m, 5),
      s: N(m, 6),
      frac: m[7] ?? "",
      offset: zone(m[8]),
    }),
  },
  {
    name: "RFC 2822 / HTTP date",
    re: /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) (GMT|UTC|Z|[+-]\d{4})\b/,
    parse: (m) => ({
      y: N(m, 3),
      mo: mon(m[2] ?? ""),
      d: N(m, 1),
      h: N(m, 4),
      mi: N(m, 5),
      s: N(m, 6),
      frac: "",
      offset: zone(m[7]),
    }),
  },
  {
    name: "Go log / slashes",
    re: /\b(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?\b/,
    parse: (m) => ({ y: N(m, 1), mo: N(m, 2), d: N(m, 3), h: N(m, 4), mi: N(m, 5), s: N(m, 6), frac: m[7] ?? "" }),
  },
  {
    name: "klog (Kubernetes)",
    re: /^([IWEF])(\d{2})(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{6})\b/,
    parse: (m, year) => ({ y: year, mo: N(m, 2), d: N(m, 3), h: N(m, 4), mi: N(m, 5), s: N(m, 6), frac: m[7] ?? "" }),
  },
  {
    name: "syslog (RFC 3164)",
    re: /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) {1,2}(\d{1,2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?\b/,
    parse: (m, year) => ({ y: year, mo: mon(m[1] ?? ""), d: N(m, 2), h: N(m, 3), mi: N(m, 4), s: N(m, 5), frac: m[6] ?? "" }),
  },
  {
    name: "Unix epoch",
    // 10 digits (seconds), 13 (ms), 16 (µs) or 19 (ns), optionally with a fraction; at line start or as a JSON/logfmt time field.
    re: /(?:^|(?:"(?:ts|time|timestamp|@timestamp|t)"\s*:\s*"?|\b(?:ts|time|timestamp)=))(\d{10}|\d{13}|\d{16}|\d{19})(?:\.(\d{1,9}))?(?=\D|$)/,
    parse: () => null, // handled separately
  },
];

function epochParts(digits: string, fracDigits: string): { ms: number; frac: string } {
  // Normalize to seconds + fraction string.
  const secLen = digits.length - (digits.length === 13 ? 3 : digits.length === 16 ? 6 : digits.length === 19 ? 9 : 0);
  const sec = Number(digits.slice(0, secLen));
  const frac = (digits.slice(secLen) + fracDigits).replace(/0+$/, "");
  return { ms: sec * 1000, frac };
}

export default defineTool({
  id: "log-timestamp-normalizer",
  name: "Log Timestamp Normalizer",
  short: "Convert mixed log timestamps (syslog, nginx, ISO, epoch, klog…) to one format in UTC.",
  category: "backend",
  keywords: [
    "log timestamp converter",
    "normalize log timestamps",
    "convert syslog time to utc",
    "nginx log time to iso",
    "merge logs by time",
    "epoch to iso in logs",
    "log time zone converter",
  ],
  aliases: ["logtime", "log-normalize"],
  runtime: "pure",
  input: z.object({
    logs: z.string().describe("Log lines").meta({ widget: "code", exact: true }),
    output: z.enum(["iso-utc", "iso-offset", "epoch-ms"]).default("iso-utc").describe("Convert timestamps to"),
    sourceTimeZone: z
      .string()
      .default("UTC")
      .describe("Time zone of timestamps without an offset (IANA)")
      .meta({ widget: "text" }),
    targetTimeZone: z
      .string()
      .default("UTC")
      .describe("Zone for ISO with offset output (IANA)")
      .meta({ widget: "text", showWhen: { output: ["iso-offset"] } }),
    year: z.number().int().min(1970).max(2100).optional().describe("Year for syslog/klog lines (default: current year)"),
    sort: z.boolean().default(false).describe("Sort lines by time (lines without a timestamp follow the line before them)"),
  }),
  output: z.object({
    summary: z.string(),
    output: z.string(),
    formats: z.array(z.object({ format: z.string(), lines: z.number() })),
    range: z.object({ first: z.string(), last: z.string(), span: z.string() }).nullable(),
    warnings: z.array(z.string()),
  }),
  primary: "logs",
  async run(i, ctx) {
    if (!i.logs.trim())
      throw new ToolError("empty_input", "Paste some log lines.", {
        hint: "Lines from several services with different timestamp formats can be mixed.",
      });
    for (const tz of [i.sourceTimeZone, i.targetTimeZone])
      if (!isValidTimeZone(tz))
        throw new ToolError("bad_timezone", `Unknown time zone "${tz}".`, {
          hint: "Use an IANA name such as UTC, Asia/Kolkata or America/New_York.",
        });
    const year = i.year ?? ctx.now().getUTCFullYear();
    const warnings = new Set<string>();
    const counts = new Map<string, number>();
    const lines = i.logs.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");

    const fmt = (ms: number, frac: string): string => {
      if (i.output === "epoch-ms")
        return `${ms + Number(frac.padEnd(3, "0").slice(0, 3))}${frac.length > 3 ? `.${frac.slice(3)}` : ""}`;
      const f = frac ? `.${frac}` : "";
      if (i.output === "iso-utc") return `${new Date(ms).toISOString().slice(0, 19)}${f}Z`;
      const local = Math.round(tzOffset(ms, i.targetTimeZone) / 60000);
      const sign = local < 0 ? "-" : "+";
      const a = Math.abs(local);
      return `${new Date(ms + local * 60000).toISOString().slice(0, 19)}${f}${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
    };

    const rows = lines.map((line, idx) => {
      for (const f of FORMATS) {
        const m = f.re.exec(line);
        if (!m) continue;
        let ms: number;
        let frac: string;
        let start = m.index;
        let text = m[0];
        let jsonNumber = false;
        if (f.name === "Unix epoch") {
          const digits = m[1] as string;
          const e = epochParts(digits, m[2] ?? "");
          ms = e.ms;
          frac = e.frac;
          start = m.index + m[0].length - digits.length - (m[2] ? m[2].length + 1 : 0);
          text = digits + (m[2] ? `.${m[2]}` : "");
          // A bare JSON number becomes a quoted string, so the line stays valid JSON.
          jsonNumber = /"\s*:\s*$/.test(line.slice(0, start));
          if (ms < Date.UTC(2000, 0, 1) || ms > Date.UTC(2100, 0, 1)) continue;
        } else {
          const p = f.parse(m, year);
          if (!p || p.mo < 1 || p.mo > 12 || p.d < 1 || p.d > 31 || p.h > 23 || p.mi > 59 || p.s > 60) continue;
          const wall = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, Math.min(p.s, 59));
          if (p.offset !== undefined) ms = wall - p.offset * 60000;
          else {
            const z = zonedToUtc(wall, i.sourceTimeZone);
            ms = z.ms;
            if (z.note) warnings.add(`Line ${idx + 1}: ${z.note}`);
            if (i.sourceTimeZone === "UTC")
              warnings.add(
                "Some timestamps have no offset and were read as UTC; set the source time zone if they're local time.",
              );
          }
          if (f.name === "syslog (RFC 3164)" || f.name === "klog (Kubernetes)")
            warnings.add(`${f.name} timestamps have no year; ${year} was assumed.`);
          frac = p.frac;
          if (f.name === "Apache / nginx access log") {
            // Keep the brackets.
            start = m.index + 1;
            text = m[0].slice(1, -1);
          }
          if (f.name === "klog (Kubernetes)") {
            // Keep the severity letter in front: replace only the date-time part.
            start = m.index + 1;
            text = m[0].slice(1);
          }
        }
        counts.set(f.name, (counts.get(f.name) ?? 0) + 1);
        const formatted = fmt(ms, frac);
        const out = jsonNumber && i.output !== "epoch-ms" ? `"${formatted}"` : formatted;
        return {
          line: line.slice(0, start) + out + line.slice(start + text.length),
          ms: ms + Number(frac.padEnd(3, "0").slice(0, 3)),
          idx,
        };
      }
      return { line, ms: undefined as number | undefined, idx };
    });

    // Lines without a timestamp (stack traces, continuations) stay attached to the previous timestamped line.
    let ordered = rows;
    if (i.sort) {
      const groups: { ms: number; idx: number; lines: string[] }[] = [];
      for (const r of rows) {
        if (r.ms === undefined && groups.length) (groups.at(-1) as { lines: string[] }).lines.push(r.line);
        else groups.push({ ms: r.ms ?? Number.NEGATIVE_INFINITY, idx: r.idx, lines: [r.line] });
      }
      groups.sort((a, b) => a.ms - b.ms || a.idx - b.idx);
      ordered = groups.flatMap((g) => g.lines.map((line) => ({ line, ms: undefined, idx: 0 })));
    }
    const stamped = rows.filter((r) => r.ms !== undefined).map((r) => r.ms as number);
    const unmatched = rows.length - stamped.length;
    let range: { first: string; last: string; span: string } | null = null;
    if (stamped.length) {
      const lo = Math.min(...stamped);
      const hi = Math.max(...stamped);
      const s = Math.round((hi - lo) / 1000);
      range = {
        first: new Date(lo).toISOString(),
        last: new Date(hi).toISOString(),
        span:
          s < 60
            ? `${s}s`
            : s < 3600
              ? `${Math.floor(s / 60)}m ${s % 60}s`
              : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`,
      };
    }
    if (!i.sort && stamped.some((v, k) => k > 0 && v < (stamped[k - 1] as number)))
      warnings.add("Lines aren't in time order; turn on sorting to merge them chronologically.");
    return {
      summary: `${stamped.length} of ${rows.length} line${rows.length === 1 ? "" : "s"} converted${counts.size ? ` · ${[...counts.keys()].join(", ")}` : ""}${unmatched ? ` · ${unmatched} without a timestamp` : ""}`,
      output: ordered.map((r) => r.line).join("\n"),
      formats: [...counts].map(([format, n]) => ({ format, lines: n })),
      range,
      warnings: [...warnings],
    };
  },
  examples: [
    {
      name: "Three services, three formats",
      input: {
        logs: '127.0.0.1 - - [09/Dec/2026:23:59:58 +0530] "GET /api/orders HTTP/1.1" 502 157\n{"level":"error","ts":1796840399.123,"msg":"upstream timeout"}\nDec  9 18:29:59 web-1 app[812]: retrying order 42',
        sort: true,
      },
      expect: {
        summary: "3 of 3 lines converted · Apache / nginx access log, Unix epoch, syslog (RFC 3164)",
        output:
          '{"level":"error","ts":"2026-12-09T18:19:59.123Z","msg":"upstream timeout"}\n127.0.0.1 - - [2026-12-09T18:29:58Z] "GET /api/orders HTTP/1.1" 502 157\n2026-12-09T18:29:59Z web-1 app[812]: retrying order 42',
        formats: [
          { format: "Apache / nginx access log", lines: 1 },
          { format: "Unix epoch", lines: 1 },
          { format: "syslog (RFC 3164)", lines: 1 },
        ],
        range: { first: "2026-12-09T18:19:59.123Z", last: "2026-12-09T18:29:59.000Z", span: "10m 0s" },
        warnings: [
          "Some timestamps have no offset and were read as UTC; set the source time zone if they're local time.",
          "syslog (RFC 3164) timestamps have no year; 2026 was assumed.",
        ],
      },
    },
    {
      name: "Local times to UTC (IST)",
      input: {
        logs: "2026-12-01 09:15:02,481 INFO  [main] Started in 3.2s\n2026-12-01 09:15:03,007 WARN  [pool-1] Slow query",
        sourceTimeZone: "Asia/Kolkata",
      },
      expect: (o: unknown) => (o as { output: string }).output.startsWith("2026-12-01T03:45:02.481Z INFO"),
    },
  ],
  related: ["timestamp-converter", "timezone-converter", "text-diff", "regex-tester"],
  seo: {
    title: "Log Timestamp Normalizer — mixed log times to UTC",
    description:
      "Convert timestamps in mixed logs (syslog, nginx, ISO 8601, epoch, log4j, Go, klog) to ISO UTC or epoch, and sort lines from different services by time.",
    intro:
      "Paste log lines from different services and get every timestamp in one format, in UTC or your time zone, with the option to merge them into a single timeline.",
    body: `## What this tool does

During an incident you often have logs from a load balancer, an application and a database side by side, each with its own timestamp format and time zone. This tool finds the timestamp in each line and rewrites it in place as ISO 8601 UTC, ISO with the offset of a zone you choose, or epoch milliseconds. The rest of each line is left exactly as it was.

## Formats it recognizes

| Format | Example |
| --- | --- |
| ISO 8601 / RFC 3339, log4j, Python | \`2026-12-01T09:15:02.481+05:30\`, \`2026-12-01 09:15:02,481\` |
| Apache / nginx access log | \`[09/Dec/2026:23:59:58 +0530]\` |
| RFC 2822 / HTTP date | \`Wed, 09 Dec 2026 18:29:58 GMT\` |
| Go \`log\` package | \`2026/12/09 18:29:58\` |
| syslog (RFC 3164) | \`Dec  9 18:29:59\` |
| klog (Kubernetes components) | \`I1209 18:29:59.123456\` |
| Unix epoch | seconds, ms, µs or ns at the start of a line or in a \`ts\`/\`time\` field |

Fractional seconds are kept with their original precision, so microsecond and nanosecond timestamps don't lose digits.

## Time zones

Timestamps with an offset or Z are converted exactly. Ones without (syslog, Go, many log4j patterns) are read in the **source time zone** you set, with daylight-saving transitions handled; the tool warns when it had to assume UTC. syslog and klog lines don't include a year, so the current year is used unless you set one.

## What isn't treated as a timestamp

Long numbers are only read as epoch times at the start of a line or in a field named \`ts\`, \`time\`, \`timestamp\` or \`@timestamp\`, and only when they fall between 2000 and 2100, so order IDs and byte counts stay untouched. Dates with impossible values (month 13, hour 99) are ignored. When an epoch number is a bare JSON value it becomes a quoted string, so JSON log lines stay valid.

## Merging logs

Turn on **sort** to order all lines by time. Lines without a timestamp, such as stack trace continuations, stay attached to the line above them, so multi-line errors stay intact. The summary shows the formats found, the time range and how many lines had no timestamp.`,
    faq: [
      {
        q: "How do I convert syslog timestamps to UTC?",
        a: "Paste the lines, set the source time zone to the server's zone, and the tool converts them to ISO UTC. syslog has no year, so set it if the logs aren't from this year.",
      },
      {
        q: "Can I merge logs from several services by time?",
        a: "Yes. Paste them together and turn on sort; every format is converted to one timeline, and multi-line entries stay together.",
      },
      {
        q: "Does it change anything else in the log line?",
        a: "No. Only the first timestamp in each line is replaced; the message, levels and fields are kept as they were.",
      },
    ],
  },
  since: "2026-12-05",
});
