import { createHmac } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { base32Decode, base32Encode } from "../../lib/base32";
import { runTool } from "../../run";
import tool, { hotp } from "./index";
import { SEEDS, VECTORS } from "./vectors";

const enc = (s: string) => new TextEncoder().encode(s);
const run = (input: Record<string, unknown>, at = new Date("2026-12-10T00:00:00Z")) =>
  runTool(tool, input, createFixedContext(at));
const out = async (input: Record<string, unknown>, at?: Date) => {
  const r = await run(input, at);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as {
    valid: boolean | null;
    code: string;
    previous: string;
    next: string;
    otpauthUri: string;
    warnings: string[];
  };
};

/** Independent TOTP on node:crypto. */
function nodeTotp(secret: Buffer, t: number, algo: string, digits: number): string {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(Math.floor(t / 30)));
  const h = createHmac(algo, secret).update(b).digest();
  const o = (h[h.length - 1] as number) & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

describe("totp-generator", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ secret: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  for (const v of VECTORS)
    for (const algo of ["sha1", "sha256", "sha512"] as const)
      it(`RFC 6238 T=${v.time} ${algo}`, async () => {
        expect(await hotp(enc(SEEDS[algo]), Math.floor(v.time / 30), algo, 8)).toBe(v[algo]);
        // Through the tool: base32 secret, fixed clock.
        const o = await out({ secret: base32Encode(enc(SEEDS[algo])), algorithm: algo, digits: 8 }, new Date(v.time * 1000));
        expect(o.code).toBe(v[algo]);
      });

  it("matches node:crypto for random secrets and times", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 10, maxLength: 40 }),
        fc.integer({ min: 0, max: 4_000_000_000 }),
        async (key, t) => {
          return (await hotp(key, Math.floor(t / 30), "sha1", 6)) === nodeTotp(Buffer.from(key), t, "sha1", 6);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("base32 round trip and RFC 4648 vectors", () => {
    const v: [string, string][] = [
      ["", ""],
      ["f", "MY======"],
      ["fo", "MZXQ===="],
      ["foo", "MZXW6==="],
      ["foob", "MZXW6YQ="],
      ["fooba", "MZXW6YTB"],
      ["foobar", "MZXW6YTBOI======"],
    ];
    for (const [plain, b32] of v) {
      expect(base32Encode(enc(plain))).toBe(b32);
      expect(new TextDecoder().decode(base32Decode(b32))).toBe(plain);
    }
    expect(base32Decode("mzxw 6ytb-oi")).toEqual(enc("foobar"));
  });

  it("checks codes with ±1 window and diagnoses clock skew", async () => {
    const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    const now = await out({ secret });
    expect((await out({ secret, check: now.previous })).valid).toBe(true);
    const at = new Date("2026-12-10T00:00:00Z");
    const skewed = await out({ secret }, new Date(at.getTime() - 150_000));
    const r = await out({ secret, check: skewed.code });
    expect(r.valid).toBe(false);
    expect(r.warnings.join()).toMatch(/150 s ago/);
  });

  it("parses otpauth URIs and rebuilds them", async () => {
    const o = await out({
      secret: "otpauth://totp/Acme:asha%40acme.example?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Acme&digits=8",
    });
    expect(o.code).toMatch(/^\d{8}$/);
    expect(o.otpauthUri).toBe(
      "otpauth://totp/Acme:asha%40acme.example?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Acme&algorithm=SHA1&digits=8&period=30",
    );
    expect(o.warnings.join()).toMatch(/Google Authenticator/);
  });

  it("rejects bad secrets without echoing them", async () => {
    const r = await run({ secret: "SECRET1SENTINEL0" });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("SENTINEL");
    if (!r.ok) expect(r.error.message).not.toMatch(/"1"/);
    expect((await out({ secret: "JBSWY3DP" })).warnings.join()).toMatch(/128 bits/);
  });
});
