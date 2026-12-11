import { describe, expect, it } from "vitest";
import { runTool } from "../../run";
import tool from "./index";

describe("sip-calculator", () => {
  it("matches the annuity-due formula", async () => {
    const r = await runTool(tool, { monthly: 1000, annualReturn: 12, years: 1 });
    if (!r.ok) throw new Error(r.error.message);
    const i = 0.01;
    const fv = 1000 * (((1 + i) ** 12 - 1) / i) * (1 + i);
    expect((r.output as { maturity: number }).maturity).toBe(Math.round(fv));
  });
  it("0% return gives back what you put in", async () => {
    const r = await runTool(tool, { monthly: 500, annualReturn: 0, years: 3 });
    expect(r.ok && (r.output as { maturity: number }).maturity).toBe(18_000);
  });
});
