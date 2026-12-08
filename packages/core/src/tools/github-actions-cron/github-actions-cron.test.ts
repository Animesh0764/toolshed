import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { compress, localCronToUtc } from "./convert";
import tool from "./index";

describe("localCronToUtc", () => {
  it("shifts by a half-hour offset", () => {
    expect(localCronToUtc("30 9 * * 1-5", 330)).toEqual(["0 4 * * 1-5"]);
    expect(localCronToUtc("0 0 * * *", 330)).toEqual(["30 18 * * *"]);
  });
  it("moves the day of week across midnight, in both directions", () => {
    expect(localCronToUtc("0 2 * * 1", 330)).toEqual(["30 20 * * 0"]);
    expect(localCronToUtc("0 2 * * 0", 330)).toEqual(["30 20 * * 6"]);
    expect(localCronToUtc("0 22 * * 5", -300)).toEqual(["0 3 * * 6"]);
    expect(localCronToUtc("0 2 * * 7", 330)).toEqual(["30 20 * * 6"]); // 7 is Sunday
  });
  it("splits hours that land on different UTC days", () => {
    expect(localCronToUtc("0 3,9 * * 1", 330)).toEqual(["30 21 * * 0", "30 3 * * 1"]);
  });
  it("splits minute sets that map to different hours", () => {
    expect(localCronToUtc("*/15 9-17 * * 1-5", 330)).toEqual(["0,15 4-12 * * 1-5", "30,45 3-11 * * 1-5"]);
  });
  it("refuses to move the day of month", () => {
    expect(() => localCronToUtc("0 2 1 * *", 330)).toThrow(/day of month/);
    expect(localCronToUtc("0 12 1 * *", 330)).toEqual(["30 6 1 * *"]);
  });
  it("compresses runs into ranges", () => {
    expect(compress([0, 1, 2, 5, 7, 8])).toBe("0-2,5,7,8");
  });
});

describe("github-actions-cron", () => {
  const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
  it("rejects macros, wrong field counts, bad zones and empty input with hints", async () => {
    for (const input of [
      { expression: "" },
      { expression: "@daily" },
      { expression: "0 0 * * * *" },
      { expression: "0 0 * * *", timezone: "Mars/Base" },
    ]) {
      const r = await run(input);
      expect(r.ok, JSON.stringify(input)).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });
  it("warns about intervals under 5 minutes and DST zones", async () => {
    const r = await run({ expression: "*/2 * * * *", writtenIn: "utc" });
    if (!r.ok) throw new Error(r.error.message);
    expect((r.output as { warnings: string[] }).warnings.join()).toMatch(/once every 5 minutes/);
    const ny = await run({ expression: "17 9 * * 1-5", writtenIn: "local", timezone: "America/New_York" });
    if (!ny.ok) throw new Error(ny.error.message);
    expect((ny.output as { utc: string[]; warnings: string[] }).utc).toEqual(["17 14 * * 1-5"]); // EST in December
    expect((ny.output as { warnings: string[] }).warnings.join()).toMatch(/daylight saving/);
  });
  it("writes YAML with every line", async () => {
    const r = await run({ expression: "0 3,9 * * 1", writtenIn: "local", timezone: "Asia/Kolkata" });
    if (!r.ok) throw new Error(r.error.message);
    expect((r.output as { yaml: string }).yaml).toBe('on:\n  schedule:\n    - cron: "30 21 * * 0"\n    - cron: "30 3 * * 1"');
  });
});
