import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { checkChar } from "./index";

const run = (gstin: string) => runTool(tool, { gstin }, createFixedContext());
const out = async (gstin: string) => {
  const r = await run(gstin);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { valid: boolean; reasons: string[]; warnings: string[]; pan: string | null };
};

/** Independent implementation of Luhn mod N (N = 36), written from the general algorithm, right to left. */
function luhnMod36(payload: string): string {
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let factor = 2;
  let sum = 0;
  for (let i = payload.length - 1; i >= 0; i--) {
    let addend = factor * chars.indexOf(payload[i] as string);
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / 36) + (addend % 36);
    sum += addend;
  }
  return chars[(36 - (sum % 36)) % 36] as string;
}

const alnum = fc.constantFrom(..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""));

describe("gstin-validator", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("check character matches an independent Luhn mod 36 implementation", () => {
    fc.assert(
      fc.property(fc.array(alnum, { minLength: 14, maxLength: 14 }), (cs) => checkChar(cs.join("")) === luhnMod36(cs.join(""))),
      { numRuns: 1000 },
    );
  });

  it("detects every single-character substitution", async () => {
    const good = "27AAPFU0939F1ZV";
    for (let i = 0; i < 15; i++)
      for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
        if (c === good[i]) continue;
        const bad = good.slice(0, i) + c + good.slice(i + 1);
        expect(checkChar(bad.slice(0, 14)) === bad[14], bad).toBe(false);
      }
  });

  it("normalizes spaces, hyphens and case", async () => {
    const o = await out("27aapfu0939f1zv");
    expect(o.valid).toBe(true);
    expect(o.warnings[0]).toMatch(/uppercase/);
    expect((await out("27 AAPFU 0939F 1ZV")).valid).toBe(true);
  });

  it("explains structural errors", async () => {
    expect((await out("27AAPFU0939F1Z")).reasons[0]).toMatch(/15 characters/);
    expect((await out("00AAPFU0939F1ZV")).reasons.join()).toMatch(/isn't a GST state code/);
    expect((await out("27AAPF10939F1ZV")).reasons.join()).toMatch(/must be a PAN/);
    expect((await out("27AAPQU0939F1ZV")).reasons.join()).toMatch(/holder type/);
  });
});
