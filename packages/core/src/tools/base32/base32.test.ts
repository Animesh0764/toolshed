import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { decode32, encode32 } from "./index";

const enc = (s: string) => new TextEncoder().encode(s);
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());

describe("base32", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("RFC 4648 §10 vectors (base32 and base32hex)", () => {
    const v: [string, string, string][] = [
      ["", "", ""],
      ["f", "MY======", "CO======"],
      ["fo", "MZXQ====", "CPNG===="],
      ["foo", "MZXW6===", "CPNMU==="],
      ["foob", "MZXW6YQ=", "CPNMUOG="],
      ["fooba", "MZXW6YTB", "CPNMUOJ1"],
      ["foobar", "MZXW6YTBOI======", "CPNMUOJ1E8======"],
    ];
    for (const [plain, b32, b32hex] of v) {
      expect(encode32(enc(plain), "rfc4648", true)).toBe(b32);
      expect(encode32(enc(plain), "base32hex", true)).toBe(b32hex);
      expect(new TextDecoder().decode(decode32(b32hex, "base32hex"))).toBe(plain);
    }
  });

  it("round-trips any bytes in every variant", () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 64 }),
        fc.constantFrom("rfc4648", "base32hex", "crockford"),
        fc.boolean(),
        (b, v, pad) => {
          return Buffer.from(decode32(encode32(b, v as never, pad), v as never)).equals(Buffer.from(b));
        },
      ),
      { numRuns: 500 },
    );
  });

  it("Crockford tolerates I, L, O and lowercase", () => {
    expect(new TextDecoder().decode(decode32("csqpyrk1e8", "crockford"))).toBe("foobar");
    expect(new TextDecoder().decode(decode32("CSQPYRKIE8", "crockford"))).toBe("foobar");
  });

  it("explains digits in a standard secret", async () => {
    const r = await run({ text: "JBSW0Y3DP", mode: "decode" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toMatch(/base32hex or Crockford/);
  });
});
