import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { valid: boolean; reasons: string[]; warnings: string[]; regex: string; holderType: string | null };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("pan-validator", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ pan: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("valid agrees with the published regex for any 10-char string", async () => {
    const ch = fc.constantFrom(..."ABCPHFXZ0123459".split(""));
    await fc.assert(
      fc.asyncProperty(fc.array(ch, { minLength: 10, maxLength: 10 }), async (cs) => {
        const pan = cs.join("");
        const o = await out({ pan });
        return o.valid === (new RegExp(o.regex).test(pan) && pan.slice(5, 9) !== "0000");
      }),
      { numRuns: 500 },
    );
  });

  it("5th-character check for individuals and companies", async () => {
    expect((await out({ pan: "ABCPR1234F", name: "Sharma" })).warnings[0]).toMatch(/surname/);
    expect((await out({ pan: "AAACT1234F", name: "Tata Motors" })).warnings).toHaveLength(1);
  });

  it("explains each structural problem", async () => {
    expect((await out({ pan: "ABCP1234F" })).reasons[0]).toMatch(/10 characters/);
    expect((await out({ pan: "ABCPR12A4F" })).reasons.join()).toMatch(/6–9 must be digits/);
    expect((await out({ pan: "ABCPR0000F" })).reasons.join()).toMatch(/0000/);
    expect((await out({ pan: " abcpr1234f " })).valid).toBe(true);
  });
});
