import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import explainer from "../cron-explainer/index";
import tool from "./index";

type Out = { result: string; formats: { platform: string; expression: string }[]; nextRuns: string[]; warnings: string[] };
const out = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const fmt = (o: Out, p: string) => o.formats.find((f) => f.platform.startsWith(p))?.expression;

describe("cron-generator", () => {
  it("rejects a bad time zone with a hint", async () => {
    const r = await runTool(tool, { timezone: "Nowhere/X" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("expressions for each frequency", async () => {
    expect((await out({ frequency: "hourly", minute: 5, days: [] })).result).toBe("5 * * * *");
    expect((await out({ frequency: "daily", hour: 0, minute: 0, days: [] })).result).toBe("0 0 * * *");
    expect((await out({ frequency: "weekly", days: ["MON", "WED", "FRI"] })).result).toBe("0 9 * * 1,3,5");
    expect((await out({ frequency: "weekly" })).result).toBe("0 9 * * *");
    expect((await out({ frequency: "yearly", month: 4, dayOfMonth: 1 })).result).toBe("0 9 1 4 *");
  });

  it("day names and ? placement", async () => {
    const o = await out({ frequency: "weekly", days: ["MON", "TUE", "WED", "FRI"] });
    expect(fmt(o, "AWS")).toBe("cron(0 9 ? * MON-WED,FRI *)");
    expect(fmt(await out({ frequency: "daily", days: [] }), "AWS")).toBe("cron(0 9 * * ? *)");
  });

  it("every generated expression is accepted by the explainer", async () => {
    for (const input of [
      { frequency: "minutes", everyMinutes: 7 },
      { frequency: "monthly", dayOfMonth: 31 },
      { frequency: "weekly", days: ["SUN", "SAT"] },
    ]) {
      const o = await out(input);
      const r = await runTool(explainer, { expression: o.result }, createFixedContext());
      expect(r.ok, o.result).toBe(true);
    }
  });

  it("warnings: uneven intervals, short months, non-UTC platforms", async () => {
    expect((await out({ frequency: "minutes", everyMinutes: 7 })).warnings.join()).toMatch(/restarts every hour/);
    expect((await out({ frequency: "monthly", dayOfMonth: 31 })).warnings.join()).toMatch(/skipped/);
    expect((await out({ timezone: "Asia/Kolkata" })).warnings.join()).toMatch(/UTC/);
  });
});
