import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { VECTORS } from "./vectors";

type Out = {
  valid: boolean | null;
  result?: string;
  digests: { algorithm: string; digest: string }[];
  matchedAlgorithm: string | null;
  warnings: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("hash-generator", () => {
  for (const v of VECTORS) {
    it(v.name, async () => {
      expect((await out({ text: v.input, algorithm: v.algorithm })).result).toBe(v.expected);
    });
  }

  it("matches node:crypto for arbitrary input", async () => {
    const algos = ["md5", "sha1", "sha224", "sha256", "sha384", "sha512", "sha3-256", "sha3-512"];
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: "grapheme" }), fc.constantFrom(...algos), async (s, a) => {
        return (await out({ text: s, algorithm: a })).result === createHash(a).update(s).digest("hex");
      }),
      { numRuns: 150 },
    );
  });

  it("hashes hex and base64 bytes", async () => {
    expect((await out({ text: "616263", inputEncoding: "hex", algorithm: "md5" })).result).toBe(
      "900150983cd24fb0d6963f7d28e17f72",
    );
    expect((await out({ text: "YWJj", inputEncoding: "base64", algorithm: "md5" })).result).toBe(
      "900150983cd24fb0d6963f7d28e17f72",
    );
    const r = await run({ text: "abc", inputEncoding: "hex" });
    expect(r.ok).toBe(false);
  });

  it("finds the matching algorithm for a pasted checksum, with prefixes and case ignored", async () => {
    const o = await out({ text: "abc", expected: "SHA3-256: 3A985DA74FE225B2045C172D6BD390BD855F086E3E9D525B46BFE24511431532" });
    expect([o.valid, o.matchedAlgorithm]).toEqual([true, "SHA3-256"]);
    const b = await out({ text: "abc", expected: "sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=" });
    expect(b.matchedAlgorithm).toBe("SHA-256");
  });

  it("mismatch explains size and newline", async () => {
    const o = await out({
      text: "abc\n",
      algorithm: "sha256",
      expected: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    });
    expect(o.valid).toBe(false);
    expect(o.warnings.join("\n")).toMatch(/ends with a newline/);
    expect(o.warnings.join("\n")).toMatch(/32 bytes, the size of SHA-256/);
  });

  it("uppercase and weak-algorithm warning", async () => {
    const o = await out({ text: "abc", algorithm: "md5", uppercase: true });
    expect(o.result).toBe("900150983CD24FB0D6963F7D28E17F72");
    expect(o.warnings[0]).toMatch(/broken/);
  });
});
