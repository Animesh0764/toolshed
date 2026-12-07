import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { mode: string; result: string; binary: boolean; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("base64", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("matches Node's Buffer for arbitrary unicode (round-trip)", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: "grapheme", minLength: 1 }), fc.boolean(), fc.boolean(), async (s, urlSafe, padding) => {
        const enc = await out({ text: s, mode: "encode", urlSafe, padding });
        let expected = Buffer.from(s).toString(urlSafe ? "base64url" : "base64");
        if (urlSafe && padding) expected = expected.padEnd(Math.ceil(expected.length / 4) * 4, "=");
        if (!padding) expected = expected.replace(/=+$/, "");
        if (enc.result !== expected) return false;
        const dec = await out({ text: enc.result, mode: "decode" });
        return dec.binary || dec.result === s;
      }),
      { numRuns: 200 },
    );
  });

  it("RFC 4648 §10 test vectors", async () => {
    const v: [string, string][] = [
      ["f", "Zg=="],
      ["fo", "Zm8="],
      ["foo", "Zm9v"],
      ["foob", "Zm9vYg=="],
      ["fooba", "Zm9vYmE="],
      ["foobar", "Zm9vYmFy"],
    ];
    for (const [plain, b64] of v) {
      expect((await out({ text: plain, mode: "encode" })).result).toBe(b64);
      expect((await out({ text: b64, mode: "decode" })).result).toBe(plain);
    }
  });

  it("decodes wrapped, unpadded and url-safe input", async () => {
    expect((await out({ text: "SGVsbG8s\nIFdvcmxk\nIQ" })).result).toBe("Hello, World!");
    expect((await out({ text: "VG9vbHNoZWQg4pyTIDxvaz4_" })).result).toBe("Toolshed ✓ <ok>?");
  });

  it("binary decodes to hex", async () => {
    const o = await out({ text: "AAECAwT/", mode: "decode" });
    expect([o.binary, o.result]).toEqual([true, "0001020304ff"]);
  });

  it("auto mode encodes plain words that are technically valid base64", async () => {
    const o = await out({ text: "test" });
    expect(o.mode).toBe("encode");
    expect(o.warnings[0]).toMatch(/also valid base64/);
  });

  it("reports the line and column of a bad character", async () => {
    const r = await run({ text: 'SGVs\nbG8"sIQ==', mode: "decode" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect([r.error.code, r.error.line, r.error.column]).toEqual(["invalid_base64", 2, 4]);
  });

  it("rejects impossible lengths and misplaced padding", async () => {
    for (const text of ["abcde", "ab=cd"]) {
      const r = await run({ text, mode: "decode" });
      expect(r.ok).toBe(false);
    }
  });

  it("wraps at 64 for PEM", async () => {
    const o = await out({ text: "x".repeat(100), mode: "encode", wrap: "64" });
    expect(o.result.split("\n").map((l) => l.length)).toEqual([64, 64, 8]);
  });
});
