import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatInZone, isValidTimeZone, tzOffset, zonedToUtc } from "../../lib/time";

/** Parse "2026-12-10 15:30", "15:30", "3pm", "3:30 pm" or "now" as wall time in `tz` (date defaults to today there). */
function parseWall(raw: string, tz: string, now: Date): number {
  const s = raw.trim().toLowerCase();
  if (!s || s === "now") return now.getTime();
  const localNow = new Date(now.getTime() + tzOffset(now.getTime(), tz));
  let y = localNow.getUTCFullYear();
  let mo = localNow.getUTCMonth() + 1;
  let d = localNow.getUTCDate();
  let rest = s;
  const date = /^(\d{4})-(\d{2})-(\d{2})[ t]?(.*)$/.exec(s);
  if (date) {
    y = Number(date[1]);
    mo = Number(date[2]);
    d = Number(date[3]);
    rest = (date[4] as string).trim();
  }
  let h = 0;
  let mi = 0;
  if (rest) {
    const t = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(rest);
    if (!t)
      throw new ToolError("invalid_time", `"${raw.trim()}" isn't a time I can read.`, {
        hint: "Use 15:30, 3:30 pm, 2026-12-10 15:30 or now.",
      });
    h = Number(t[1]);
    mi = Number(t[2] ?? 0);
    if (t[3]) {
      if (h < 1 || h > 12) throw new ToolError("invalid_time", "With am/pm, the hour must be 1–12.");
      h = (h % 12) + (t[3] === "pm" ? 12 : 0);
    }
    if (h > 23 || mi > 59) throw new ToolError("invalid_time", "Hours run 0–23 and minutes 0–59.");
  }
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1)
    throw new ToolError("invalid_time", `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")} isn't a real date.`);
  return zonedToUtc(Date.UTC(y, mo - 1, d, h, mi), tz).ms;
}

const hourIn = (ms: number, tz: string) => new Date(ms + tzOffset(ms, tz)).getUTCHours();
const short = (ms: number, tz: string) => {
  const local = new Date(ms + tzOffset(ms, tz));
  return `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
};

export default defineTool({
  id: "timezone-converter",
  name: "Time Zone Converter & Meeting Planner",
  short: "Convert a time across time zones (IST first) and find meeting hours that suit everyone.",
  category: "encoding",
  keywords: [
    "time zone converter",
    "ist to est",
    "ist to pst",
    "meeting planner time zones",
    "convert time zones",
    "ist to gmt",
    "best time for meeting across time zones",
  ],
  aliases: ["tz", "timezone", "meeting"],
  runtime: "pure",
  input: z.object({
    time: z.string().default("now").describe("Time (15:30, 3pm, 2026-12-10 15:30 or now)").meta({ widget: "text" }),
    from: z.string().default("Asia/Kolkata").describe("Time zone of that time (IANA name)").meta({ widget: "text" }),
    zones: z
      .array(z.string())
      .default(["Asia/Kolkata", "UTC", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Singapore"])
      .describe("Show in these time zones"),
    workStart: z.number().int().min(0).max(23).default(9).describe("Working hours start (local)"),
    workEnd: z.number().int().min(1).max(24).default(18).describe("Working hours end (local)"),
  }),
  output: z.object({
    summary: z.string(),
    converted: z.array(z.object({ zone: z.string(), time: z.string() })),
    grid: z.array(z.record(z.string(), z.string())).describe("24 hourly slots on that day; ✓ marks working hours"),
    bestSlots: z.array(z.string()).describe("Hours inside everyone's working hours"),
    warnings: z.array(z.string()),
  }),
  primary: "time",
  async run({ time, from, zones, workStart, workEnd }, ctx) {
    for (const tz of [from, ...zones])
      if (!isValidTimeZone(tz))
        throw new ToolError("bad_timezone", `Unknown time zone "${tz}".`, {
          hint: "Use IANA names such as Asia/Kolkata, Europe/London or America/New_York.",
        });
    if (workEnd <= workStart) throw new ToolError("invalid_hours", "Working hours must end after they start.");
    const ms = parseWall(time, from, ctx.now());
    const warnings: string[] = [];
    const list = zones.includes(from) ? zones : [from, ...zones];
    const converted = list.map((zone) => ({ zone, time: formatInZone(new Date(ms), zone) }));

    // Grid: 24 hourly slots starting at local midnight in `from`.
    const localMidnight = Date.UTC(
      new Date(ms + tzOffset(ms, from)).getUTCFullYear(),
      new Date(ms + tzOffset(ms, from)).getUTCMonth(),
      new Date(ms + tzOffset(ms, from)).getUTCDate(),
    );
    const start = zonedToUtc(localMidnight, from).ms;
    const grid: Record<string, string>[] = [];
    const bestSlots: string[] = [];
    for (let i = 0; i < 24; i++) {
      const slot = start + i * 3600_000;
      const row: Record<string, string> = {};
      let everyone = true;
      for (const z of list) {
        const h = hourIn(slot, z);
        const working = h >= workStart && h < workEnd;
        everyone &&= working;
        row[z] = `${short(slot, z)}${working ? " ✓" : ""}`;
      }
      grid.push(row);
      if (everyone) bestSlots.push(`${short(slot, from)} ${from}`);
    }
    if (!bestSlots.length)
      warnings.push(
        `No hour falls inside ${workStart}:00–${workEnd}:00 for every zone; look for slots where most columns have ✓.`,
      );
    // Grid rows are whole hours in `from`; zones whose offset differs by a fraction of an hour show :30 or :45.
    const fromOff = tzOffset(ms, from) / 60000;
    const offHour = list.filter((z) => (((tzOffset(ms, z) / 60000 - fromOff) % 60) + 60) % 60 !== 0);
    if (offHour.length)
      warnings.push(
        `Grid rows are whole hours in ${from}; ${offHour.join(", ")} ${offHour.length === 1 ? "is" : "are"} offset from it by a fraction of an hour, so ${offHour.length === 1 ? "it shows" : "they show"} :30 or :45.`,
      );
    const fromTime = converted[0]?.time ?? "";
    return {
      summary: `${fromTime} in ${from}${bestSlots.length ? ` · ${bestSlots.length} overlapping work hour${bestSlots.length === 1 ? "" : "s"}` : " · no common work hours"}`,
      converted,
      grid,
      bestSlots,
      warnings,
    };
  },
  examples: [
    {
      name: "3 pm IST around the world",
      input: { time: "2026-12-10 15:00", zones: ["Asia/Kolkata", "UTC", "Europe/London", "America/New_York"] },
      expect: (o: unknown) => {
        const out = o as { converted: { zone: string; time: string }[]; bestSlots: string[] };
        return (
          out.converted[1]?.time === "2026-12-10 09:30:00 (Thu) +00:00" &&
          out.converted[3]?.time === "2026-12-10 04:30:00 (Thu) -05:00" &&
          out.bestSlots.length === 0
        );
      },
    },
    {
      name: "India and London overlap",
      input: { time: "2026-12-10 09:00", zones: ["Asia/Kolkata", "Europe/London"] },
      expect: (o: unknown) =>
        (o as { bestSlots: string[] }).bestSlots.join(", ") === "15:00 Asia/Kolkata, 16:00 Asia/Kolkata, 17:00 Asia/Kolkata",
    },
  ],
  related: ["timestamp-converter", "cron-explainer", "indian-number-format", "uuid-generator"],
  seo: {
    title: "Time Zone Converter — IST to EST, PST, GMT and more",
    description:
      "Convert a time between IST and any time zone, with DST handled, and see a 24-hour grid of working hours to find meeting slots that suit everyone.",
    intro:
      "Pick a time in one zone (IST by default) and see it everywhere else, plus a 24-hour grid that marks working hours in each city, so you can find a meeting time that works for the whole team.",
    body: `## What this tool does

It converts a time from one time zone to several others and lays out the whole day as a grid: one row per hour, one column per zone, with ✓ where that hour is inside working hours. Rows where every column has ✓ are listed as the best meeting slots.

Type the time as \`15:30\`, \`3 pm\`, \`2026-12-10 15:30\` or \`now\`. Without a date, today's date in the source zone is used. Zones use IANA names (\`Asia/Kolkata\`, \`America/New_York\`, \`Europe/London\`), which carry the full history of daylight saving rules, so conversions on any date are right.

## Daylight saving time

India doesn't observe daylight saving time, but the US, UK, Europe and Australia do, and on different dates. That's why the gap between IST and New York is 10½ hours in winter and 9½ hours in summer, and IST to London is 5½ hours in winter and 4½ in summer. For a few weeks in March and in October/November the US and Europe are out of step with each other, a classic cause of missed meetings. Always convert with a date.

## Working hours

Set the working day (9:00 to 18:00 by default) and the grid marks the hours that fall inside it in each zone. For India and the UK the overlap is the Indian afternoon; for India and the US East Coast there's usually no overlap within normal hours, so the tool tells you, and the grid shows the least bad options (early morning in New York, evening in India).

## Offsets that aren't whole hours

IST is UTC+5:30, Nepal is UTC+5:45 and some Australian zones are +9:30 or +10:30, so a grid aligned to IST hours shows :30 and :45 elsewhere. The tool notes when that happens.

## Related

For Unix timestamps and ISO strings, use the timestamp converter; for cron schedules in a given zone, the cron explainer.`,
    faq: [
      {
        q: "What is the time difference between IST and EST?",
        a: "IST is 10 hours 30 minutes ahead of US Eastern Standard Time (winter) and 9 hours 30 minutes ahead of Eastern Daylight Time (March to November).",
      },
      {
        q: "What is the best meeting time for India and the US?",
        a: "Usually 7:30–9:30 pm IST, which is 9–11 am in New York in winter (10 am–noon in summer). For the US West Coast, early morning IST matches the previous evening there.",
      },
      {
        q: "Does India have daylight saving time?",
        a: "No. India uses IST (UTC+5:30) all year, so the difference to countries with daylight saving changes twice a year.",
      },
    ],
  },
  since: "2026-12-05",
});
