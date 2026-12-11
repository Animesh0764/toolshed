import { describe, expect, it } from "vitest";
import { runTool } from "../../run";
import tool from "./index";

describe("ppf-calculator", () => {
  it("first year earns interest on the deposit", async () => {
    const r = await runTool(tool, { yearly: 100_000, rate: 7.1, years: 15 });
    expect(r.ok && (r.output as { schedule: { balance: number }[] }).schedule[0]?.balance).toBe(107_100);
  });
  it("only allows 15 years plus 5-year extensions", async () => {
    expect((await runTool(tool, { yearly: 1000, years: 17 })).ok).toBe(false);
    expect((await runTool(tool, { yearly: 1000, years: 20 })).ok).toBe(true);
  });
});
