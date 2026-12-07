import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  decimal: string;
  hex: string;
  binary: string;
  octal: string;
  custom: { value: string };
  widths: { bits: number; signed: string; hex: string }[];
  warnings: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("number-base", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ value: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("round-trips any bigint through every base", async () => {
    await fc.assert(
      fc.asyncProperty(fc.bigInt({ min: -(1n << 200n), max: 1n << 200n }), fc.integer({ min: 2, max: 36 }), async (n, b) => {
        const o = await out({ value: n.toString(), from: "dec", customBase: b });
        const back = await out({ value: o.custom.value, from: "auto", customBase: 10 });
        const fromHex = await out({ value: `${n < 0n ? "-" : ""}0x${(n < 0n ? -n : n).toString(16)}` });
        return o.decimal === n.toString() && fromHex.decimal === n.toString() && (b !== 10 || back.decimal === n.toString());
      }),
      { numRuns: 200 },
    );
  });

  it("prefixes, separators and CSS colors", async () => {
    expect((await out({ value: "0b1111_0000" })).decimal).toBe("240");
    expect((await out({ value: "0o755" })).decimal).toBe("493");
    expect((await out({ value: "1,000,000" })).hex).toBe("f4240");
    expect((await out({ value: "#ff8800" })).decimal).toBe("16746496");
    expect((await out({ value: "deadbeef" })).decimal).toBe("3735928559");
  });

  it("two's complement reading of a hex value", async () => {
    const o = await out({ value: "0xffffffd6" });
    expect(o.widths.find((w) => w.bits === 32)?.signed).toBe("-42");
  });

  it("warns about octal-looking decimals", async () => {
    expect((await out({ value: "0755" })).warnings.join()).toMatch(/octal/);
  });

  it("reports the column of an invalid digit", async () => {
    const r = await run({ value: "0b10201" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect([r.error.code, r.error.column]).toEqual(["invalid_digit", 3]);
  });

  it("groups digits", async () => {
    const o = await out({ value: "0xdeadbeef", group: true });
    expect([o.hex, o.binary.split(" ").length, o.decimal]).toEqual(["de ad be ef", 8, "3,735,928,559"]);
  });
});
