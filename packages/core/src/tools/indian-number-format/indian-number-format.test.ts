import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { groupIndian, words } from "./index";

type Out = { indian: string; international: string; words: string; cheque: string; short: string; warnings: string[] };
const run = (value: string, currency = true) => runTool(tool, { value, currency }, createFixedContext());
const out = async (value: string, currency = true) => {
  const r = await run(value, currency);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("indian-number-format", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("grouping matches Intl.NumberFormat('en-IN') for safe integers", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), (n) => {
        return groupIndian(String(n)) === n.toLocaleString("en-IN");
      }),
      { numRuns: 1000 },
    );
  });

  it("words: known values", () => {
    expect(words(0n)).toBe("zero");
    expect(words(100000n)).toBe("one lakh");
    expect(words(10000000n)).toBe("one crore");
    expect(words(1000000000000n)).toBe("one lakh crore");
    expect(words(1001n)).toBe("one thousand one");
    expect(words(99999n)).toBe("ninety nine thousand nine hundred ninety nine");
    expect(words(110110n)).toBe("one lakh ten thousand one hundred ten");
  });

  it("words are unique per number (sampled below 10 lakh)", { timeout: 30_000 }, () => {
    const seen = new Map<string, number>();
    for (let n = 0; n < 1_000_000; n += 37) {
      const w = words(BigInt(n));
      expect(seen.has(w), `${n} and ${seen.get(w)}: ${w}`).toBe(false);
      seen.set(w, n);
    }
  });

  it("parses units, currency symbols and Indian commas", async () => {
    expect((await out("1.5 crore")).indian).toBe("1,50,00,000");
    expect((await out("45L")).indian).toBe("45,00,000");
    expect((await out("₹ 2,50,000/-")).indian).toBe("2,50,000");
    expect((await out("Rs. 12.5k")).indian).toBe("12,500");
    expect((await out("2 billion")).indian).toBe("2,00,00,00,000");
    expect((await run("12 bananas")).ok).toBe(false);
    expect((await run("1.2.3")).ok).toBe(false);
  });

  it("paise rounding and negatives", async () => {
    expect((await out("10.999")).words).toBe("Eleven rupees");
    expect((await out("1.01")).cheque).toBe("Rupees One and One Paise Only");
    expect((await out("-250")).words).toBe("Minus two hundred fifty rupees");
    expect((await out("3.14", false)).words).toBe("Three point one four");
  });
});
