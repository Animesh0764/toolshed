import { createHmac } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { VECTORS } from "./vectors";

type Out = { valid: boolean | null; result: string; diagnostics: string[]; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("hmac-generator", () => {
  for (const v of VECTORS) {
    it(v.name, async () => {
      const o = await out({
        message: v.dataHex,
        messageEncoding: "hex",
        key: v.keyHex,
        keyEncoding: "hex",
        algorithm: v.algorithm,
      });
      expect(o.result).toBe(v.expected);
    });
  }

  it("matches node:crypto", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string(),
        fc.string({ minLength: 1 }),
        fc.constantFrom("sha1", "sha256", "sha384", "sha512", "sha3-256", "md5"),
        async (m, k, a) => {
          return (await out({ message: m, key: k, algorithm: a })).result === createHmac(a, k).update(m).digest("hex");
        },
      ),
      { numRuns: 120 },
    );
  });

  it("base64url output", async () => {
    const o = await out({ message: "x", key: "k", outputEncoding: "base64url" });
    expect(o.result).toBe(createHmac("sha256", "k").update("x").digest("base64url"));
  });

  it("verifies and diagnoses mismatches", async () => {
    const keyHex = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
    const sig = createHmac("sha256", Buffer.from(keyHex, "hex")).update("msg").digest("hex");
    expect((await out({ message: "msg", key: keyHex, keyEncoding: "hex", expected: sig.toUpperCase() })).valid).toBe(true);
    const asText = await out({ message: "msg", key: keyHex, expected: sig });
    expect(asText.valid).toBe(false);
    expect(asText.diagnostics[0]).toMatch(/key decoded as hex/);
    expect(asText.warnings.join()).toMatch(/looks like hex/);
    const nl = await out({ message: "msg\n", key: keyHex, keyEncoding: "hex", expected: sig });
    expect(nl.diagnostics[0]).toMatch(/trailing newline/);
    const algo = await out({ message: "msg", key: "k", expected: createHmac("sha512", "k").update("msg").digest("base64") });
    expect(algo.diagnostics[0]).toMatch(/HMAC-SHA-512/);
  });

  it("errors don't echo the key", async () => {
    const r = await run({ message: "x", key: "SECRET-SENTINEL", keyEncoding: "hex" });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("SECRET-SENTINEL");
    const e = await run({ message: "x", key: "" });
    expect(e.ok).toBe(false);
  });
});
