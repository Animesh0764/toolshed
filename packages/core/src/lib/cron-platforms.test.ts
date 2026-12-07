import { describe, expect, it } from "vitest";
import { createFixedContext } from "../context";
import { runTool } from "../run";
import generator from "../tools/cron-generator/index";
import { cronPlatforms } from "./cron-platforms";

const get = (expr: string, p: string, tz = "UTC") => cronPlatforms(expr, tz).find((x) => x.platform.startsWith(p))?.expression;

describe("cronPlatforms", () => {
  it("day-of-week numbers become names; ? goes in the unused day field", () => {
    expect(get("30 9 * * 1-5", "AWS")).toBe("cron(30 9 ? * MON-FRI *)");
    expect(get("0 0 1 * *", "Quartz")).toBe("0 0 0 1 * ?");
    expect(get("0 0 * * 0,7", "AWS")).toBe("cron(0 0 ? * SUN,SUN *)");
    expect(get("*/5 * * * *", "Quartz")).toBe("0 */5 * * * ?");
    expect(get("*/5 * * * *", "AWS")).toBe("cron(0/5 * * * ? *)");
    expect(get("0 0 */2 * *", "AWS")).toBe("cron(0 0 1/2 * ? *)");
    // Day names containing W or L must not be mistaken for special characters.
    expect(get("0 0 * * 3", "AWS")).toBe("cron(0 0 ? * WED *)");
  });

  it("omits Quartz/AWS when the schedule can't be expressed the same way", () => {
    expect(get("0 0 1 * 1", "AWS")).toBeUndefined(); // dom OR dow
    expect(get("0 0 * * */2", "AWS")).toBeUndefined(); // dow step: different numbering
    expect(get("0 0 1 * 1", "Kubernetes")).toBe('schedule: "0 0 1 * 1"');
  });

  it("time zones and macros", () => {
    expect(get("0 9 * * *", "Kubernetes", "Asia/Kolkata")).toBe('schedule: "0 9 * * *"\ntimeZone: "Asia/Kolkata"');
    expect(cronPlatforms("@daily").map((p) => p.platform)).toEqual(["Kubernetes CronJob", "GitHub Actions"]);
  });

  it("agrees with the cron generator's Quartz and AWS output", async () => {
    for (const input of [
      { frequency: "weekly", hour: 9, minute: 30, days: ["MON", "TUE", "WED", "THU", "FRI"] },
      { frequency: "monthly", hour: 2, minute: 0, dayOfMonth: 15 },
      { frequency: "daily", hour: 0, minute: 0 },
      { frequency: "minutes", everyMinutes: 10 },
    ]) {
      const r = await runTool(generator, input, createFixedContext());
      if (!r.ok) throw new Error(r.error.message);
      const o = r.output as { result: string; formats: { platform: string; expression: string }[] };
      expect(get(o.result, "AWS")).toBe(o.formats.find((f) => f.platform === "AWS EventBridge")?.expression);
      expect(get(o.result, "Quartz")).toBe(o.formats.find((f) => f.platform.startsWith("Quartz"))?.expression);
    }
  });
});
