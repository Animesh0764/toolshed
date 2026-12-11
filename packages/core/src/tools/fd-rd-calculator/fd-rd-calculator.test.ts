import { describe, expect, it } from "vitest";
import { runTool } from "../../run";
import tool from "./index";

const run = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { maturity: number; deposited: number };
};

describe("fd-rd-calculator", () => {
  it("yearly compounding for one year is simple interest", async () => {
    expect((await run({ amount: 100_000, rate: 8, months: 12, compounding: "yearly" })).maturity).toBe(108_000);
  });
  it("a 1-month RD earns one month of interest on one instalment", async () => {
    const o = await run({ type: "rd", amount: 1000, rate: 12, months: 1 });
    expect(o.deposited).toBe(1000);
    expect(o.maturity).toBe(Math.round(1000 * 1.03 ** (1 / 3)));
  });
});
