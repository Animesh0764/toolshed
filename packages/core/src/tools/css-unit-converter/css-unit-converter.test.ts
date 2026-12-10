import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  px: number;
  table: { unit: string; value: string }[];
  converted: { rem: string }[];
  notes: string[];
  summary: string;
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const unit = (o: Out, u: string) => o.table.find((r) => r.unit === u)?.value;

describe("css-unit-converter", () => {
  it("rejects empty, malformed and unknown units with a hint", async () => {
    for (const value of ["", "abc", "12furlongs"]) {
      const r = await run({ value });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("uses the spec's absolute ratios", async () => {
    const o = await out({ value: "1in" });
    expect(o.px).toBe(96);
    expect(unit(o, "pt")).toBe("72pt");
    expect(unit(o, "pc")).toBe("6pc");
    expect(unit(o, "cm")).toBe("2.54cm");
    expect(unit(o, "Q")).toBe("101.6Q");
  });

  it("respects root and parent font sizes", async () => {
    expect((await out({ value: "1rem", rootFontSize: 10 })).px).toBe(10);
    expect((await out({ value: "2em", parentFontSize: 20 })).px).toBe(40);
    expect((await out({ value: "150%", parentFontSize: 12 })).px).toBe(18);
  });

  it("uses the smaller side for vmin", async () => {
    expect((await out({ value: "10vmin", viewportWidth: 390, viewportHeight: 844 })).px).toBe(39);
  });

  it("notes a missing unit and reads it as px", async () => {
    const o = await out({ value: "12" });
    expect(o.px).toBe(12);
    expect(o.notes[0]).toMatch(/no unit/);
  });

  it("converts comma-separated lists", async () => {
    const o = await out({ value: "4px, 8px" });
    expect(o.converted.map((c) => c.rem)).toEqual(["0.25rem", "0.5rem"]);
  });
});
