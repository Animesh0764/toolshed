import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { summary: string; expression: string; nextRuns: Record<string, string>[]; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const ok = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.output as Out;
};

describe("cron-explainer", () => {
  it.each([
    ["", "empty_input"],
    ["* * * *", "field_count"],
    ["* * * * * * *", "field_count"],
    ["61 * * * *", "parse_error"],
    ["0 0 30 2 *", "never_runs"],
    ["@reboot", "reboot"],
    ["@fortnightly", "bad_macro"],
  ])("rejects %j as %s with a hint", async (expression, code) => {
    const r = await run({ expression });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe(code);
      expect(r.error.hint).toBeTruthy();
    }
  });

  it("rejects unknown timezones", async () => {
    const r = await run({ expression: "* * * * *", timezones: ["Mars/Olympus"] });
    expect(!r.ok && r.error.code).toBe("bad_timezone");
  });

  it("expands macros", async () => {
    for (const [m, e] of [
      ["@hourly", "0 * * * *"],
      ["@weekly", "0 0 * * 0"],
      ["@YEARLY", "0 0 1 1 *"],
    ]) {
      expect((await ok({ expression: m as string, count: 1 })).expression).toBe(e);
    }
  });

  it("uses OR semantics for day-of-month + day-of-week, matching the warning", async () => {
    const o = await ok({ expression: "0 9 13 * 5", timezones: ["UTC"], count: 3 });
    // From Thu 2026-12-10: Fri 11th (dow), Sun 13th (dom), Fri 18th (dow)
    expect(o.nextRuns.map((r) => r.UTC?.slice(0, 10))).toEqual(["2026-12-11", "2026-12-13", "2026-12-18"]);
  });

  it("supports 6-field expressions and warns", async () => {
    const o = await ok({ expression: "*/30 * * * * *", timezones: ["UTC"], count: 2 });
    expect(o.nextRuns.map((r) => r.relative)).toEqual(["in 30s", "in 1m"]);
    expect(o.warnings.join(" ")).toMatch(/6 fields/);
  });

  it("warns about missing days and DST", async () => {
    expect((await ok({ expression: "0 0 31 * *", count: 1 })).warnings.join(" ")).toMatch(/day 31 are skipped/);
    const dst = await ok({ expression: "30 2 * * *", scheduleTimezone: "Europe/London", count: 1 });
    expect(dst.warnings.join(" ")).toMatch(/daylight saving/);
    const ist = await ok({ expression: "30 2 * * *", scheduleTimezone: "Asia/Kolkata", count: 1 });
    expect(ist.warnings).toEqual([]);
  });

  it("tolerates extra whitespace", async () => {
    expect((await ok({ expression: "  0   12 * *  1 ", count: 1 })).expression).toBe("0 12 * * 1");
  });
});
