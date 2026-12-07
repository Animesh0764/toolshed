import { ToolError } from "../../errors";

export const MACROS: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

const MONTHS = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface Normalized {
  expression: string; // 5 or 6 fields, macros expanded
  hasSeconds: boolean;
  parts: string[];
}

export function normalize(input: string): Normalized {
  const raw = input.trim().replace(/\s+/g, " ");
  if (!raw) throw new ToolError("empty_input", "Expression is empty.", { hint: "Try */5 * * * * or @daily." });
  const lower = raw.toLowerCase();
  if (lower === "@reboot") {
    throw new ToolError("reboot", "@reboot runs once when the cron daemon starts, so it has no schedule to explain.", {
      hint: "Use a time-based expression such as 0 3 * * *.",
    });
  }
  if (lower.startsWith("@")) {
    const m = MACROS[lower];
    if (!m)
      throw new ToolError("bad_macro", `Unknown macro ${raw.split(" ")[0]}.`, {
        hint: `Known macros: ${Object.keys(MACROS).join(", ")}, @reboot.`,
      });
    return { expression: m, hasSeconds: false, parts: m.split(" ") };
  }
  const parts = raw.split(" ");
  if (parts.length < 5 || parts.length > 6) {
    throw new ToolError("field_count", `A cron expression has 5 fields (or 6 with seconds); this has ${parts.length}.`, {
      hint: "Fields are: minute hour day-of-month month day-of-week. Example: 30 9 * * 1-5",
    });
  }
  return { expression: parts.join(" "), hasSeconds: parts.length === 6, parts };
}

function compress(values: number[]): string[] {
  // [1,2,3,5] -> ["1-3","5"]
  const out: string[] = [];
  let i = 0;
  while (i < values.length) {
    let j = i;
    while (j + 1 < values.length && (values[j + 1] as number) === (values[j] as number) + 1) j++;
    out.push(j - i >= 2 ? `${values[i]}–${values[j]}` : values.slice(i, j + 1).join(", "));
    i = j + 1;
  }
  return out;
}

export function fieldMeaning(name: string, raw: string, values: number[], fullRange: number): string {
  const unit: Record<string, string> = {
    second: "second",
    minute: "minute",
    hour: "hour",
    dayOfMonth: "day of the month",
    month: "month",
    dayOfWeek: "day of the week",
  };
  if (raw === "*" || raw === "?" || values.length >= fullRange) return `every ${unit[name]}`;
  const step = /^(\*|\d+(?:-\d+)?)\/(\d+)$/.exec(raw);
  if (step && name !== "dayOfWeek" && name !== "month") {
    const from = step[1] === "*" ? "" : ` from ${step[1]}`;
    return `every ${step[2]} ${unit[name]}s${from} (${values.join(", ")})`;
  }
  if (name === "month") return values.map((v) => MONTHS[v]).join(", ");
  if (name === "dayOfWeek") {
    const uniq = [...new Set(values.map((v) => (v === 7 ? 0 : v)))].sort((a, b) => a - b);
    return compress(uniq)
      .map((r) => r.replace(/\d+/g, (d) => DAYS[Number(d)] as string))
      .join(", ");
  }
  return compress(values).join(", ");
}

export function hasDst(tz: string, year: number): boolean {
  const offset = (d: Date) =>
    new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
      .formatToParts(d)
      .find((p) => p.type === "timeZoneName")?.value;
  return offset(new Date(Date.UTC(year, 0, 15))) !== offset(new Date(Date.UTC(year, 6, 15)));
}
