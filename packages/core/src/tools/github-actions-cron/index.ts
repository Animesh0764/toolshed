import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { cjsInterop } from "../../lib/interop";
import { formatInZone, formatRelative, isValidTimeZone, tzOffset } from "../../lib/time";
import { ConvertError, localCronToUtc } from "./convert";

const HINT = "GitHub Actions takes 5 fields: minute hour day-of-month month day-of-week, such as 30 4 * * 1-5.";

export default defineTool({
  id: "github-actions-cron",
  name: "GitHub Actions Cron Schedule Helper",
  short: "Check a GitHub Actions schedule, convert local times to UTC and see the next runs.",
  category: "backend",
  keywords: [
    "github actions cron",
    "github actions schedule",
    "on schedule cron",
    "github workflow cron timezone",
    "github actions cron utc",
    "schedule workflow github",
    "cron ist to utc",
    "github cron not running",
  ],
  aliases: ["gh-cron"],
  runtime: "pure",
  input: z.object({
    expression: z.string().describe("Cron expression, 5 fields").meta({ widget: "text", placeholder: "30 9 * * 1-5" }),
    writtenIn: z
      .enum(["utc", "local"])
      .default("local")
      .describe("Is the expression in UTC already, or in your local time (to convert to UTC)?"),
    timezone: z.string().default("Asia/Kolkata").describe("Your timezone (IANA name), for conversion and the next-run times"),
    count: z.number().int().min(1).max(20).default(5).describe("How many upcoming runs to list"),
  }),
  output: z.object({
    summary: z.string(),
    utc: z.array(z.string()).describe("Cron expression(s) to put in the workflow, in UTC"),
    yaml: z.string(),
    nextRuns: z.array(z.record(z.string(), z.string())),
    warnings: z.array(z.string()),
  }),
  primary: "expression",
  async run({ expression, writtenIn, timezone, count }, ctx) {
    const expr = expression
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/\s+/g, " ");
    if (!expr) throw new ToolError("empty_input", "Enter a cron expression.", { hint: HINT });
    if (expr.startsWith("@"))
      throw new ToolError("macro", `GitHub Actions doesn't support ${expr.split(" ")[0]}.`, {
        hint: "Write it out: @daily is 0 0 * * *, @hourly is 0 * * * *.",
      });
    if (expr.split(" ").length !== 5)
      throw new ToolError("field_count", `GitHub Actions cron has exactly 5 fields; this has ${expr.split(" ").length}.`, {
        hint: HINT,
      });
    if (!isValidTimeZone(timezone))
      throw new ToolError("bad_timezone", `Unknown timezone "${timezone}".`, {
        hint: "Use an IANA name such as Asia/Kolkata, Europe/London or America/New_York.",
      });

    const now = ctx.now();
    const warnings: string[] = [];
    let utc: string[] = [expr];
    if (writtenIn === "local" && timezone !== "UTC") {
      const offset = Math.round(tzOffset(now.getTime(), timezone) / 60000);
      const jan = tzOffset(Date.UTC(now.getUTCFullYear(), 0, 15), timezone);
      const jul = tzOffset(Date.UTC(now.getUTCFullYear(), 6, 15), timezone);
      try {
        utc = localCronToUtc(expr, offset);
      } catch (e) {
        if (e instanceof ConvertError)
          throw new ToolError("cant_convert", `Can't convert this to UTC: ${e.message}.`, {
            hint: "Convert by hand, or write the expression in UTC and choose 'utc'.",
          });
        throw e;
      }
      if (jan !== jul)
        warnings.push(
          `${timezone} changes its clocks for daylight saving, and GitHub schedules don't. This conversion uses today's offset (UTC${offset >= 0 ? "+" : "-"}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")}), so for part of the year the run will be an hour off in local time.`,
        );
    }

    const { CronExpressionParser } = await import("cron-parser").then(cjsInterop);
    const cronstrue = await import("cronstrue").then(cjsInterop);
    const parsers = utc.map((e) => {
      try {
        return CronExpressionParser.parse(e, { currentDate: now, tz: "UTC", strict: false });
      } catch (err) {
        throw new ToolError("parse_error", `Invalid cron expression: ${(err as Error).message}.`, { hint: HINT });
      }
    });
    // Merge the next runs of every line.
    const times: Date[] = [];
    for (const p of parsers) for (let i = 0; i < Math.max(count, 50) && p.hasNext(); i++) times.push(p.next().toDate());
    const sorted = [...new Map(times.map((t) => [t.getTime(), t])).values()].sort((a, b) => a.getTime() - b.getTime());
    const nextRuns = sorted
      .slice(0, count)
      .map((d) => ({ UTC: formatInZone(d, "UTC"), [timezone]: formatInZone(d, timezone), relative: formatRelative(d, now) }));

    const gaps = sorted.slice(1).map((t, i) => (t.getTime() - (sorted[i] as Date).getTime()) / 60000);
    if (gaps.some((g) => g < 5))
      warnings.push("GitHub runs scheduled workflows at most once every 5 minutes; runs closer together than that are skipped.");
    if (utc.some((e) => /^0 /.test(e)))
      warnings.push(
        "Runs at minute 0 are often delayed or dropped: the start of every hour is GitHub's busiest time. A minute like 17 is more reliable.",
      );
    const [, , dom, , dow] = (utc[0] as string).split(" ");
    if (dom !== "*" && dow !== "*")
      warnings.push(
        `Day of month (${dom}) and day of week (${dow}) are both set, so the workflow runs when either matches, not only when both do.`,
      );
    warnings.push(
      "Scheduled workflows run on the default branch only, and in public repositories GitHub disables them after 60 days without repository activity.",
    );

    let description = "";
    try {
      description = utc
        .map((e) => cronstrue.toString(e, { use24HourTimeFormat: true, throwExceptionOnParseError: true }))
        .join("; and ");
    } catch {
      description = `Runs on ${utc.join(" and ")}`;
    }
    const yaml = `on:\n  schedule:\n${utc.map((e) => `    - cron: "${e}"`).join("\n")}`;
    return {
      summary: `${description} (UTC)${writtenIn === "local" && timezone !== "UTC" ? ` · converted from ${timezone}` : ""}`,
      utc,
      yaml,
      nextRuns,
      warnings,
    };
  },
  examples: [
    {
      name: "9:30 IST on weekdays",
      input: { expression: "30 9 * * 1-5", writtenIn: "local", timezone: "Asia/Kolkata", count: 3 },
      expect: {
        summary: "At 04:00, Monday through Friday (UTC) · converted from Asia/Kolkata",
        utc: ["0 4 * * 1-5"],
        yaml: 'on:\n  schedule:\n    - cron: "0 4 * * 1-5"',
        nextRuns: [
          { UTC: "2026-12-10 04:00:00 (Thu) +00:00", "Asia/Kolkata": "2026-12-10 09:30:00 (Thu) +05:30", relative: "in 4h" },
          { UTC: "2026-12-11 04:00:00 (Fri) +00:00", "Asia/Kolkata": "2026-12-11 09:30:00 (Fri) +05:30", relative: "in 1d 4h" },
          { UTC: "2026-12-14 04:00:00 (Mon) +00:00", "Asia/Kolkata": "2026-12-14 09:30:00 (Mon) +05:30", relative: "in 4d 4h" },
        ],
        warnings: [
          "Runs at minute 0 are often delayed or dropped: the start of every hour is GitHub's busiest time. A minute like 17 is more reliable.",
          "Scheduled workflows run on the default branch only, and in public repositories GitHub disables them after 60 days without repository activity.",
        ],
      },
    },
    {
      name: "Early morning IST crosses midnight",
      input: { expression: "0 2 * * 1", writtenIn: "local", timezone: "Asia/Kolkata" },
      expect: (o: unknown) => (o as { utc: string[] }).utc.join() === "30 20 * * 0",
    },
    {
      name: "Already in UTC",
      input: { expression: "17 3 * * *", writtenIn: "utc", timezone: "America/New_York" },
      expect: (o: unknown) => (o as { utc: string[] }).utc.join() === "17 3 * * *",
    },
  ],
  related: ["cron-explainer", "cron-generator", "timezone-converter", "timestamp-converter"],
  seo: {
    title: "GitHub Actions Cron - schedule in UTC, from your time",
    description:
      "Write a GitHub Actions schedule in your own time zone and get the UTC cron, the workflow YAML and the next runs, with warnings for GitHub's schedule limits.",
    intro:
      "Enter the schedule you want in your local time, such as 9:30 IST on weekdays, and get the UTC cron expression GitHub Actions needs, ready-to-paste YAML and the next runs in both time zones. Or paste an existing UTC expression to check it.",
    body: `## GitHub Actions schedules run in UTC

The \`schedule\` trigger takes standard 5-field cron expressions, and GitHub evaluates them in UTC. A workflow meant to run at 9:30 in India (UTC+05:30) needs \`30 4 * * *\`, not \`30 9 * * *\`. This tool does that conversion:

- Minutes and hours are shifted by your offset, including half-hour offsets like India's.
- When the UTC time falls on the previous or next day, the day of week moves with it: 02:00 IST on Monday is 20:30 UTC on Sunday, so \`0 2 * * 1\` becomes \`30 20 * * 0\`.
- When some hours land on a different UTC day, or a step like \`*/15\` produces different minute sets, the schedule is split into several cron lines. GitHub accepts a list under \`schedule\`, and the YAML output includes every line.

If the conversion would move the day of month (for example the 1st at 02:00 IST is the last day of the previous month in UTC), it can't be expressed in cron, and the tool tells you instead of producing a wrong schedule.

## Daylight saving

Cron in GitHub doesn't follow daylight saving. For zones that change their clocks, such as Europe/London or America/New_York, the tool converts with the current offset and warns that the local run time will move by an hour for part of the year. India has no daylight saving, so IST conversions are exact all year.

## GitHub's limits

- **Every 5 minutes at most.** Schedules more frequent than that are not honoured.
- **Delays at the top of the hour.** GitHub notes that high load at the start of each hour can delay or drop scheduled runs; pick an odd minute such as 17 for anything time-sensitive.
- **Default branch only.** The schedule in the default branch's workflow file is the one that runs.
- **Inactive public repositories.** GitHub disables scheduled workflows in public repos after 60 days without activity.
- **No macros or seconds.** \`@daily\` and 6-field expressions are rejected.

## Next runs

The next runs are listed in UTC and your time zone, counted from now, so you can confirm the schedule before committing it.`,
    faq: [
      {
        q: "What time zone does GitHub Actions cron use?",
        a: "UTC. Convert your local time to UTC when writing the schedule; for India subtract 5 hours 30 minutes, so 09:30 IST is 30 4 * * *.",
      },
      {
        q: "Why didn't my scheduled workflow run on time?",
        a: "GitHub delays or drops scheduled runs under high load, especially at the start of the hour. Schedules also only run from the default branch, and public repositories have them disabled after 60 days of inactivity.",
      },
      {
        q: "Can a GitHub Actions workflow run every minute?",
        a: "No. The shortest supported interval is every 5 minutes (*/5 * * * *).",
      },
    ],
  },
  since: "2026-12-08",
});
