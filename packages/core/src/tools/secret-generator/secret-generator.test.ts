import { describe, expect, it } from "vitest";
import { createContext, createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { result: string; entropyBits: number; alphabetSize: number; warnings: string[] };
const run = (input: Record<string, unknown>, ctx = createContext()) => runTool(tool, input, ctx);
const out = async (input: Record<string, unknown>, ctx = createContext()) => {
  const r = await run(input, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("secret-generator", () => {
  it("password: every selected class present, nothing else", async () => {
    const ps = (await out({ count: 100, length: 8 })).result.split("\n");
    for (const p of ps) {
      expect(p).toHaveLength(8);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/\d/);
      expect(p).toMatch(/[!#$%&*+\-.:=?@^_~]/);
    }
    const noSym = (await out({ symbols: false, count: 50 })).result;
    expect(noSym).toMatch(/^[A-Za-z0-9\n]+$/);
  });

  it("is uniform: chi-squared over 100k hex chars stays in range", async () => {
    const s = (await out({ kind: "alphanumeric", length: 256, count: 100 })).result.replace(/\n/g, "");
    const counts = new Map<string, number>();
    for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
    expect(counts.size).toBe(62);
    const expected = s.length / 62;
    const chi = [...counts.values()].reduce((a, n) => a + (n - expected) ** 2 / expected, 0);
    // 61 degrees of freedom: p = 0.0001 at about 112.
    expect(chi).toBeLessThan(112);
  });

  it("byte-based kinds and entropy", async () => {
    expect((await out({ kind: "hex", length: 32 })).result).toMatch(/^[0-9a-f]{64}$/);
    expect((await out({ kind: "base64url", length: 32 })).result).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await out({ kind: "base64", length: 16 })).warnings.join()).toMatch(/32 bytes/);
    expect((await out({ kind: "pin", length: 6 })).result).toMatch(/^\d{6}$/);
  });

  it("excludes ambiguous characters", async () => {
    const o = await out({ kind: "alphanumeric", length: 200, excludeAmbiguous: true });
    expect(o.result).not.toMatch(/[Il1O0o]/);
    expect(o.alphabetSize).toBe(56);
  });

  it("errors when no character set is selected", async () => {
    const r = await run({ lowercase: false, uppercase: false, digits: false, symbols: false });
    expect(r.ok).toBe(false);
  });

  it("is deterministic under the fixed test context", async () => {
    const a = await out({}, createFixedContext());
    const b = await out({}, createFixedContext());
    expect(a.result).toBe(b.result);
  });
});
