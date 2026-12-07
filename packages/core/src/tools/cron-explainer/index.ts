import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { cjsInterop } from "../../lib/interop";
import { formatInZone, formatRelative, isValidTimeZone } from "../../lib/time";
import { fieldMeaning, hasDst, normalize } from "./logic";

const FIELD_NAMES = ["second", "minute", "hour", "dayOfMonth", "month", "dayOfWeek"] as const;
const FIELD_LABELS: Record<string, string> = {
  second: "Second",
  minute: "Minute",
  hour: "Hour",
  dayOfMonth: "Day of month",
  month: "Month",
  dayOfWeek: "Day of week",
};
const FULL_RANGE: Record<string, number> = {
  second: 60,
  minute: 60,
  hour: 24,
  dayOfMonth: 31,
  month: 12,
  dayOfWeek: 7,
};

export default defineTool({
  id: "cron-explainer",
  name: "Cron Expression Explainer",
  short: "Read any cron in plain English and see the next runs in any timezone.",
  category: "backend",
  keywords: [
    "cron",
    "crontab",
    "cron expression",
    "cron schedule",
    "next run",
    "cron to english",
    "crontab guru",
    "kubernetes cronjob",
  ],
  aliases: ["cron"],
  runtime: "pure",
  input: z.object({
    expression: z
      .string()
      .describe("Cron expression: 5 fields, 6 with seconds, or a macro like @daily")
      .meta({ widget: "text", placeholder: "*/15 9-18 * * 1-5" }),
    scheduleTimezone: z
      .string()
      .default("UTC")
      .describe("Timezone the scheduler runs in (crontab uses the server's clock; Kubernetes CronJobs default to UTC)"),
    timezones: z.array(z.string()).default(["UTC", "Asia/Kolkata"]).describe("Timezones to show the next runs in (IANA names)"),
    count: z.number().int().min(1).max(50).default(10).describe("How many upcoming runs to list"),
  }),
  output: z.object({
    summary: z.string(),
    expression: z.string(),
    fields: z.array(z.object({ name: z.string(), raw: z.string(), meaning: z.string() })),
    nextRuns: z.array(z.record(z.string(), z.string())),
    warnings: z.array(z.string()),
  }),
  primary: "expression",
  async run({ expression, scheduleTimezone, timezones, count }, ctx) {
    const norm = normalize(expression);
    for (const tz of [scheduleTimezone, ...timezones]) {
      if (!isValidTimeZone(tz)) {
        throw new ToolError("bad_timezone", `Unknown timezone "${tz}".`, {
          hint: "Use an IANA name such as UTC, Asia/Kolkata or America/New_York.",
        });
      }
    }
    const [{ CronExpressionParser }, cronstrue] = await Promise.all([
      import("cron-parser").then(cjsInterop),
      import("cronstrue").then(cjsInterop),
    ]);
    const now = ctx.now();

    let parsed: ReturnType<typeof CronExpressionParser.parse>;
    try {
      parsed = CronExpressionParser.parse(norm.expression, {
        currentDate: now,
        tz: scheduleTimezone,
        strict: false,
      });
    } catch (e) {
      const msg = (e as Error).message;
      if (/Invalid explicit day of month/.test(msg)) {
        throw new ToolError("never_runs", "This schedule never runs: that day doesn't exist in the selected month(s).", {
          hint: "For example, 30 2 (February 30th) never happens. Use L for the last day of the month.",
        });
      }
      throw new ToolError("parse_error", `Invalid cron expression: ${msg}.`, {
        hint: "Fields are minute (0–59), hour (0–23), day of month (1–31), month (1–12 or JAN–DEC), day of week (0–7 or SUN–SAT).",
      });
    }

    const names = norm.hasSeconds ? FIELD_NAMES : FIELD_NAMES.slice(1);
    const f = parsed.fields as unknown as Record<string, { values: (number | string)[] }>;
    const fields = names.map((name, i) => {
      const raw = norm.parts[i] as string;
      const values = (f[name]?.values ?? []).filter((v): v is number => typeof v === "number");
      return {
        name: FIELD_LABELS[name] as string,
        raw,
        meaning: fieldMeaning(name, raw, values, FULL_RANGE[name] as number),
      };
    });

    let description: string;
    try {
      description = cronstrue.toString(norm.expression, {
        use24HourTimeFormat: true,
        throwExceptionOnParseError: true,
      });
    } catch {
      description = `Runs on the schedule ${norm.expression}`;
    }

    const nextRuns: Record<string, string>[] = [];
    for (let i = 0; i < count && parsed.hasNext(); i++) {
      const d = parsed.next().toDate();
      const row: Record<string, string> = {};
      for (const tz of timezones) row[tz] = formatInZone(d, tz);
      row.relative = formatRelative(d, now);
      nextRuns.push(row);
    }

    const warnings: string[] = [];
    const domRaw = norm.parts[norm.hasSeconds ? 3 : 2] as string;
    const dowRaw = norm.parts[norm.hasSeconds ? 5 : 4] as string;
    const restricted = (r: string) => r !== "*" && r !== "?";
    if (restricted(domRaw) && restricted(dowRaw)) {
      warnings.push(
        `Day of month (${domRaw}) and day of week (${dowRaw}) are both set, so standard cron runs when EITHER matches, not only when both do.`,
      );
    }
    if (norm.hasSeconds) {
      warnings.push("This has 6 fields; the first is seconds. Standard crontab and Kubernetes CronJobs accept only 5 fields.");
    }
    if (/\b(29|30|31)\b/.test(domRaw)) {
      warnings.push(
        `Months that don't have day ${domRaw.match(/\b(29|30|31)\b/)?.[0]} are skipped. Use L for "last day of the month".`,
      );
    }
    const hourRaw = norm.parts[norm.hasSeconds ? 2 : 1] as string;
    if (hasDst(scheduleTimezone, now.getUTCFullYear()) && /(^|[^0-9])[0-3]([^0-9]|$)/.test(hourRaw) && hourRaw !== "*") {
      warnings.push(
        `${scheduleTimezone} observes daylight saving time. Jobs scheduled between 00:00 and 03:59 can be skipped or run twice when the clocks change.`,
      );
    }
    if (nextRuns.length < count) warnings.push(`Only ${nextRuns.length} upcoming run(s) found.`);

    return {
      summary: `${description} (${scheduleTimezone})`,
      expression: norm.expression,
      fields,
      nextRuns,
      warnings,
    };
  },
  examples: [
    {
      name: "Every 15 minutes in business hours on weekdays",
      input: {
        expression: "*/15 9-18 * * 1-5",
        scheduleTimezone: "UTC",
        timezones: ["UTC", "Asia/Kolkata"],
        count: 3,
      },
      expect: {
        summary: "Every 15 minutes, between 09:00 and 18:59, Monday through Friday (UTC)",
        expression: "*/15 9-18 * * 1-5",
        fields: [
          { name: "Minute", raw: "*/15", meaning: "every 15 minutes (0, 15, 30, 45)" },
          { name: "Hour", raw: "9-18", meaning: "9–18" },
          { name: "Day of month", raw: "*", meaning: "every day of the month" },
          { name: "Month", raw: "*", meaning: "every month" },
          { name: "Day of week", raw: "1-5", meaning: "Mon–Fri" },
        ],
        nextRuns: [
          {
            UTC: "2026-12-10 09:00:00 (Thu) +00:00",
            "Asia/Kolkata": "2026-12-10 14:30:00 (Thu) +05:30",
            relative: "in 9h",
          },
          {
            UTC: "2026-12-10 09:15:00 (Thu) +00:00",
            "Asia/Kolkata": "2026-12-10 14:45:00 (Thu) +05:30",
            relative: "in 9h 15m",
          },
          {
            UTC: "2026-12-10 09:30:00 (Thu) +00:00",
            "Asia/Kolkata": "2026-12-10 15:00:00 (Thu) +05:30",
            relative: "in 9h 30m",
          },
        ],
        warnings: [],
      },
    },
    {
      name: "@daily on a server running in IST",
      input: {
        expression: "@daily",
        scheduleTimezone: "Asia/Kolkata",
        timezones: ["UTC", "Asia/Kolkata"],
        count: 2,
      },
      expect: {
        summary: "At 00:00 (Asia/Kolkata)",
        expression: "0 0 * * *",
        fields: [
          { name: "Minute", raw: "0", meaning: "0" },
          { name: "Hour", raw: "0", meaning: "0" },
          { name: "Day of month", raw: "*", meaning: "every day of the month" },
          { name: "Month", raw: "*", meaning: "every month" },
          { name: "Day of week", raw: "*", meaning: "every day of the week" },
        ],
        nextRuns: [
          {
            UTC: "2026-12-10 18:30:00 (Thu) +00:00",
            "Asia/Kolkata": "2026-12-11 00:00:00 (Fri) +05:30",
            relative: "in 18h 30m",
          },
          {
            UTC: "2026-12-11 18:30:00 (Fri) +00:00",
            "Asia/Kolkata": "2026-12-12 00:00:00 (Sat) +05:30",
            relative: "in 1d 18h",
          },
        ],
        warnings: [],
      },
    },
    {
      name: "Day-of-month and day-of-week both set",
      input: {
        expression: "0 9 1 * 1",
        scheduleTimezone: "America/New_York",
        timezones: ["America/New_York"],
        count: 2,
      },
      expect: (out: unknown) => {
        const o = out as { warnings: string[]; nextRuns: Record<string, string>[] };
        return (
          o.warnings.some((w) => w.includes("EITHER")) &&
          o.nextRuns[0]?.["America/New_York"] === "2026-12-14 09:00:00 (Mon) -05:00"
        );
      },
    },
  ],
  related: ["cron-generator", "timestamp-converter", "timezone-converter"],
  seo: {
    title: "Cron Expression Explainer — plain English + next runs",
    description:
      "Translate any cron expression into plain English and list its next run times in UTC, IST or any timezone. Flags day-of-week OR traps, DST gaps, 6-field crons.",
    intro:
      "Type a cron expression to read it in plain English, check each field, and see exactly when it runs next in every timezone you care about.",
    body: `## How cron expressions work

A standard cron expression has five space-separated fields: **minute** (0–59), **hour** (0–23), **day of month** (1–31), **month** (1–12 or JAN–DEC) and **day of week** (0–7, where both 0 and 7 mean Sunday). Each field accepts \`*\` (any value), a single value, a list (\`1,15\`), a range (\`9-18\`) or a step (\`*/15\`, or \`0-30/10\`). Some schedulers, such as Quartz and node-cron, add a sixth field for **seconds** at the front. Macros such as \`@daily\`, \`@hourly\` and \`@weekly\` are shorthand for common expressions.

## What this explainer shows

- A **plain-English summary**, for example "Every 15 minutes, between 09:00 and 18:59, Monday through Friday".
- A **field-by-field breakdown** with the exact values each field matches, so \`*/15\` shows as 0, 15, 30, 45.
- The **next runs** in as many timezones as you like, with relative times such as "in 9h 30m".
- **Warnings** for the mistakes that cause real incidents.

## The scheduler's timezone matters

A cron expression has no timezone of its own. A system crontab uses the server's local clock, Kubernetes CronJobs use UTC unless \`spec.timeZone\` is set, and GitHub Actions schedules always run in UTC. Set the **scheduler timezone** to whatever your platform uses, then show the runs in UTC and IST (or your team's zones) to see when the job really fires. A \`0 0 * * *\` job on an IST server runs at 18:30 UTC the day before.

## Common traps this tool flags

1. **Day-of-month OR day-of-week.** When both fields are restricted, standard cron runs the job when *either* matches. \`0 9 1 * 1\` runs on the 1st of the month *and* every Monday, not only on Mondays that fall on the 1st.
2. **Days that don't exist.** \`0 0 31 * *\` silently skips every month with fewer than 31 days, and \`0 0 30 2 *\` never runs at all.
3. **Daylight saving time.** In zones like America/New_York or Europe/London, jobs scheduled in the early morning can be skipped or run twice when the clocks change.
4. **Six fields where five are expected.** Pasting a Quartz-style expression into crontab or a Kubernetes manifest shifts every field by one.

## From the terminal or your agent

Run \`npx toolshed-cli cron "*/15 9-18 * * 1-5" --timezones UTC --timezones Asia/Kolkata\`, or let Claude Code call the tool through MCP to check a schedule before it ships.`,
    faq: [
      {
        q: "What does */5 mean in cron?",
        a: "It's a step: every 5th value of the field's range. In the minute field, */5 matches 0, 5, 10 … 55, so the job runs every five minutes.",
      },
      {
        q: "Is Sunday 0 or 7 in cron?",
        a: "Both. Standard cron accepts 0 and 7 for Sunday in the day-of-week field, and 1 is Monday.",
      },
      {
        q: "Why did my job run on the wrong day when I set both day of month and day of week?",
        a: "When both fields are restricted, cron matches either one. To run only on a weekday that is also a specific date, check the date inside the job script.",
      },
      {
        q: "Which timezone does a Kubernetes CronJob use?",
        a: "UTC by default (more precisely, the kube-controller-manager's timezone). Since Kubernetes 1.27 you can set spec.timeZone to an IANA name like Asia/Kolkata.",
      },
    ],
  },
  since: "2026-12-04",
});
