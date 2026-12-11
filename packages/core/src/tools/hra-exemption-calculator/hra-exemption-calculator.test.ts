import { describe, expect, it } from "vitest";
import { runTool } from "../../run";
import tool from "./index";

const run = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { exempt: number; limitingRule: string };
};

describe("hra-exemption-calculator", () => {
  it("uses 40% outside the eight cities", async () => {
    const o = await run({ basic: 1_000_000, hraReceived: 600_000, rentPaid: 900_000, city: "other" });
    expect(o.exempt).toBe(400_000);
    expect(o.limitingRule).toMatch(/40%/);
  });
  it("no rent, no exemption", async () => {
    expect((await run({ basic: 500_000, hraReceived: 200_000, rentPaid: 0 })).exempt).toBe(0);
  });
});
