import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  converted: { zone: string; time: string }[];
  grid: Record<string, string>[];
  bestSlots: string[];
  warnings: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const at = (o: Out, zone: string) => o.converted.find((c) => c.zone === zone)?.time;

describe("timezone-converter", () => {
  it("IST to New York across the US DST change", async () => {
    expect(at(await out({ time: "2026-07-01 20:00", zones: ["America/New_York"] }), "America/New_York")).toBe(
      "2026-07-01 10:30:00 (Wed) -04:00",
    );
    expect(at(await out({ time: "2026-12-01 20:00", zones: ["America/New_York"] }), "America/New_York")).toBe(
      "2026-12-01 09:30:00 (Tue) -05:00",
    );
  });

  it("accepts 3pm, 3:30 PM, 15:30 and now", async () => {
    const t = (time: string) => out({ time, zones: ["UTC"] }).then((o) => at(o, "UTC"));
    expect(await t("3pm")).toBe("2026-12-10 09:30:00 (Thu) +00:00");
    expect(await t("3:30 PM")).toBe("2026-12-10 10:00:00 (Thu) +00:00");
    expect(await t("15:30")).toBe("2026-12-10 10:00:00 (Thu) +00:00");
    expect(await t("now")).toBe("2026-12-10 00:00:00 (Thu) +00:00");
  });

  it("grid has 24 rows; source zone at whole hours", async () => {
    const o = await out({ time: "2026-12-10 10:00", zones: ["Asia/Kolkata", "UTC"] });
    expect(o.grid).toHaveLength(24);
    expect(o.grid[0]?.["Asia/Kolkata"]).toBe("00:00");
    expect(o.grid[10]?.["Asia/Kolkata"]).toBe("10:00 ✓");
    expect(o.grid[10]?.UTC).toBe("04:30");
    expect(o.warnings.join()).toMatch(/UTC is offset/);
  });

  it("DST start day in Europe has a 23-hour local day but still 24 slots", async () => {
    const o = await out({ time: "2026-03-29 12:00", from: "Europe/London", zones: ["Europe/London"] });
    expect(o.grid.map((r) => r["Europe/London"]?.slice(0, 5))).toContain("02:00");
    expect(o.grid.map((r) => r["Europe/London"]?.slice(0, 5))).not.toContain("01:00");
  });

  it("errors", async () => {
    for (const input of [
      { time: "25:00" },
      { time: "13pm" },
      { time: "2026-02-30 10:00" },
      { from: "Mars/Olympus" },
      { workStart: 18, workEnd: 9 },
    ]) {
      expect((await run(input)).ok, JSON.stringify(input)).toBe(false);
    }
  });
});
