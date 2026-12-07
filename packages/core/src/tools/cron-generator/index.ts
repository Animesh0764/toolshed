import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { cjsInterop } from "../../lib/interop";
import { formatInZone, isValidTimeZone } from "../../lib/time";

const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;

/** Compact a sorted list of day numbers into ranges: [1,2,3,4,5] → "1-5". */
function ranges(ns: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < ns.length; ) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === (ns[j] as number) + 1) j++;
    out.push(j - i >= 2 ? `${ns[i]}-${ns[j]}` : ns.slice(i, j + 1).join(","));
    i = j + 1;
  }
  return out.join(",");
}

export default defineTool({
  id: "cron-generator",
  name: "Cron Expression Generator",
  short: "Build a cron schedule from plain choices, for crontab, Quartz, AWS, GitHub and Kubernetes.",
  category: "backend",
  keywords: [
    "cron generator",
    "cron expression builder",
    "crontab generator",
    "every 5 minutes cron",
    "cron every weekday at 9am",
    "aws eventbridge cron",
    "quartz cron generator",
  ],
  aliases: ["cron-builder", "crongen"],
  runtime: "pure",
  input: z.object({
    frequency: z.enum(["minutes", "hourly", "daily", "weekly", "monthly", "yearly"]).default("daily").describe("Runs"),
    everyMinutes: z
      .number()
      .int()
      .min(1)
      .max(59)
      .default(15)
      .describe("Every N minutes")
      .meta({ showWhen: { frequency: ["minutes"] } }),
    minute: z.number().int().min(0).max(59).default(0).describe("At minute"),
    hour: z
      .number()
      .int()
      .min(0)
      .max(23)
      .default(9)
      .describe("At hour (0–23)")
      .meta({ showWhen: { frequency: ["daily", "weekly", "monthly", "yearly"] } }),
    days: z
      .array(z.enum(DAYS))
      .default([])
      .describe("Only on these days of the week (empty = every day)")
      .meta({ showWhen: { frequency: ["minutes", "hourly", "daily", "weekly"] } }),
    dayOfMonth: z
      .number()
      .int()
      .min(1)
      .max(31)
      .default(1)
      .describe("Day of month")
      .meta({ showWhen: { frequency: ["monthly", "yearly"] } }),
    month: z
      .number()
      .int()
      .min(1)
      .max(12)
      .default(1)
      .describe("Month (1–12)")
      .meta({ showWhen: { frequency: ["yearly"] } }),
    timezone: z.string().default("UTC").describe("Time zone of the schedule (IANA)").meta({ widget: "text" }),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string().describe("Standard 5-field cron"),
    formats: z.array(z.object({ platform: z.string(), expression: z.string() })),
    nextRuns: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  async run(i, ctx) {
    if (!isValidTimeZone(i.timezone))
      throw new ToolError("bad_timezone", `Unknown time zone "${i.timezone}".`, {
        hint: "Use an IANA name such as UTC or Asia/Kolkata.",
      });
    const warnings: string[] = [];
    const dayNums = [...new Set(i.days.map((d) => DAYS.indexOf(d)))].sort((a, b) => a - b);
    const allDays = dayNums.length === 0 || dayNums.length === 7;
    const dow = allDays ? "*" : ranges(dayNums);
    let f: [string, string, string, string, string];
    switch (i.frequency) {
      case "minutes":
        if (60 % i.everyMinutes !== 0)
          warnings.push(
            `*/${i.everyMinutes} restarts every hour at :00, so the gap from the last run of an hour to the next hour's first is shorter than ${i.everyMinutes} minutes.`,
          );
        f = [`*/${i.everyMinutes}`, "*", "*", "*", dow];
        break;
      case "hourly":
        f = [String(i.minute), "*", "*", "*", dow];
        break;
      case "daily":
      case "weekly":
        f = [String(i.minute), String(i.hour), "*", "*", dow];
        break;
      case "monthly":
        f = [String(i.minute), String(i.hour), String(i.dayOfMonth), "*", "*"];
        if (i.dayOfMonth > 28)
          warnings.push(
            `Months without day ${i.dayOfMonth} are skipped (cron has no "last day of month"; Quartz and EventBridge support L).`,
          );
        break;
      case "yearly":
        f = [String(i.minute), String(i.hour), String(i.dayOfMonth), String(i.month), "*"];
        break;
    }
    const std = f.join(" ");
    // Quartz/EventBridge: "?" in whichever day field is unused; day names instead of numbers.
    const named = ranges(dayNums).replace(/\d/g, (d) => DAYS[Number(d)] as string);
    const [qDomFinal, qDowFinal] = f[2] !== "*" ? [f[2], "?"] : allDays ? ["*", "?"] : ["?", named];
    const quartz = `0 ${f[0]} ${f[1]} ${qDomFinal} ${f[3]} ${qDowFinal}`;
    // EventBridge documents increments as start/step: 0/15, not */15.
    const aws = `cron(${f[0].replace(/^\*\//, "0/")} ${f[1]} ${qDomFinal} ${f[3]} ${qDowFinal} *)`;
    const formats = [
      { platform: "crontab / standard", expression: std },
      {
        platform: "Kubernetes CronJob",
        expression: `schedule: "${std}"${i.timezone !== "UTC" ? `\ntimeZone: "${i.timezone}"` : ""}`,
      },
      { platform: "GitHub Actions (UTC only)", expression: `- cron: "${std}"` },
      { platform: "Quartz / Spring (@Scheduled)", expression: quartz },
      { platform: "AWS EventBridge", expression: aws },
    ];
    if (i.timezone !== "UTC")
      warnings.push(
        `GitHub Actions and classic crontab run in UTC (or the server's zone): convert ${i.timezone} times, or use Kubernetes timeZone / EventBridge Scheduler's time zone setting.`,
      );

    const [{ CronExpressionParser }, cronstrue] = await Promise.all([
      import("cron-parser").then(cjsInterop),
      import("cronstrue").then(cjsInterop),
    ]);
    const it = CronExpressionParser.parse(std, { currentDate: ctx.now(), tz: i.timezone });
    const nextRuns: string[] = [];
    for (let k = 0; k < 5 && it.hasNext(); k++) nextRuns.push(formatInZone(it.next().toDate(), i.timezone));
    const description = cronstrue.toString(std, { use24HourTimeFormat: true });
    return {
      summary: `${std} · ${description}${i.timezone !== "UTC" ? ` (${i.timezone})` : ""}`,
      result: std,
      formats,
      nextRuns,
      warnings,
    };
  },
  examples: [
    {
      name: "Weekdays at 09:30 IST",
      input: { frequency: "weekly", hour: 9, minute: 30, days: ["MON", "TUE", "WED", "THU", "FRI"], timezone: "Asia/Kolkata" },
      expect: (o: unknown) => {
        const out = o as { result: string; formats: { platform: string; expression: string }[]; nextRuns: string[] };
        return (
          out.result === "30 9 * * 1-5" &&
          out.formats.find((f) => f.platform === "AWS EventBridge")?.expression === "cron(30 9 ? * MON-FRI *)" &&
          out.formats.find((f) => f.platform.startsWith("Quartz"))?.expression === "0 30 9 ? * MON-FRI" &&
          out.nextRuns[0] === "2026-12-10 09:30:00 (Thu) +05:30"
        );
      },
    },
    {
      name: "Every 15 minutes",
      input: { frequency: "minutes", everyMinutes: 15 },
      expect: (o: unknown) => (o as { result: string }).result === "*/15 * * * *",
    },
    {
      name: "Monthly on the 1st at 02:00",
      input: { frequency: "monthly", hour: 2, minute: 0, dayOfMonth: 1 },
      expect: (o: unknown) => (o as { formats: { expression: string }[] }).formats[4]?.expression === "cron(0 2 1 * ? *)",
    },
  ],
  related: ["cron-explainer", "timezone-converter", "timestamp-converter", "docker-run-to-compose"],
  seo: {
    title: "Cron Expression Generator — crontab, Quartz, AWS, GitHub",
    description:
      "Build a cron expression by choosing how often a job runs. Get crontab, Kubernetes, GitHub Actions, Quartz and AWS EventBridge syntax, plus the next run times.",
    intro:
      "Pick a frequency, time and days, and get the cron expression for your platform, with a plain-English description and the next five run times in your time zone.",
    body: `## What this tool does

Cron syntax is compact and easy to get wrong. Choose what you want, such as every 15 minutes, daily at 09:00, weekdays at 9:30, or the 1st of every month at 02:00, and the generator writes the expression, describes it in English and lists the next runs so you can confirm it does what you meant.

## One schedule, five syntaxes

Platforms disagree on cron details, so the same schedule is shown for each:

- **crontab / standard**: five fields, \`minute hour day-of-month month day-of-week\`, as in Linux crontab, Kubernetes, GitHub Actions, Vercel and most job schedulers.
- **Kubernetes CronJob**: the same five fields, plus \`timeZone\` (Kubernetes 1.27+) when you pick a zone other than UTC.
- **GitHub Actions**: five fields in a \`schedule:\` block; always UTC, and scheduled runs can be delayed during busy periods.
- **Quartz / Spring**: a leading **seconds** field, and \`?\` in whichever of day-of-month or day-of-week isn't used.
- **AWS EventBridge**: \`cron(...)\` with six fields (adds year), \`?\` for the unused day field, and day names like \`MON-FRI\`.

## Time zones

A schedule like "09:30 every weekday" means nothing without a time zone. Classic crontab uses the server's local time, GitHub Actions uses UTC, Kubernetes uses the controller's zone unless \`timeZone\` is set, and EventBridge Scheduler lets you set one. The next-run list uses the zone you choose, and the tool warns when your platform will interpret the expression differently.

## Gotchas it warns about

- \`*/7\` minutes restarts at the top of each hour, so the interval isn't constant unless it divides 60.
- Day 29, 30 or 31 skips months that don't have it.
- Specifying both day-of-month and day-of-week in standard cron means **either** matches, a classic surprise; this generator never combines them.

## Next step

Paste any existing expression into the cron explainer to decode it field by field.`,
    faq: [
      {
        q: "What is the cron expression for every weekday at 9 am?",
        a: "0 9 * * 1-5 in standard cron. In Quartz it's 0 0 9 ? * MON-FRI and in AWS EventBridge cron(0 9 ? * MON-FRI *).",
      },
      {
        q: "Why does AWS EventBridge need a question mark?",
        a: "EventBridge (like Quartz) requires ? in either day-of-month or day-of-week, whichever you don't use, because specifying both is ambiguous.",
      },
      {
        q: "What time zone does GitHub Actions cron use?",
        a: "Always UTC. Convert your local time to UTC when writing the schedule; for IST subtract 5 hours 30 minutes.",
      },
    ],
  },
  since: "2026-12-05",
});
