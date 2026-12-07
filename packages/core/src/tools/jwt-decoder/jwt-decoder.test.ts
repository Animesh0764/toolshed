import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { JWS_VECTORS } from "./vectors";

type Out = {
  summary: string;
  valid: boolean | null;
  payload: unknown;
  verification: { signatureValid: boolean | null; reasons: string[] };
  warnings: string[];
  reasons: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const ok = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.output as Out;
};

/** Flip one character in the signature segment. */
const tamper = (t: string) => {
  const i = t.lastIndexOf(".") + 5;
  return t.slice(0, i) + (t[i] === "A" ? "B" : "A") + t.slice(i + 1);
};

describe("jwt-decoder RFC vectors", () => {
  for (const v of JWS_VECTORS) {
    it(`${v.name}: verifies (${v.source})`, async () => {
      const o = await ok({ token: v.token, key: v.key });
      expect(o.verification.signatureValid).toBe(true);
      expect(o.payload).toEqual(v.payload);
    });
    it(`${v.name}: rejects a tampered signature`, async () => {
      const o = await ok({ token: tamper(v.token), key: v.key });
      expect(o.verification.signatureValid).toBe(false);
      expect(o.valid).toBe(false);
    });
  }
});

describe("jwt-decoder edge cases", () => {
  const [hs, rs] = JWS_VECTORS as [(typeof JWS_VECTORS)[0], (typeof JWS_VECTORS)[0]];

  it("rejects malformed tokens with a hint", async () => {
    for (const [token, code] of [
      ["", "invalid_input"],
      ["   ", "empty_input"],
      ["abc.def", "bad_format"],
      ["a.b.c.d.e", "jwe"],
      ["!!!.e30.sig", "bad_base64"],
      ["bm90IGpzb24.e30.sig", "bad_header"],
    ] as const) {
      const r = await run({ token });
      expect(r.ok, token).toBe(false);
      if (!r.ok && code !== "invalid_input") {
        expect(r.error.code, token).toBe(code);
        expect(r.error.hint).toBeTruthy();
      }
    }
  });

  it("refuses algorithm confusion: PEM key for an HMAC token", async () => {
    const pem = "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE\n-----END PUBLIC KEY-----";
    const o = await ok({ token: hs.token, key: pem });
    expect(o.verification.signatureValid).toBe(false);
    expect(o.verification.reasons[0]).toMatch(/algorithm-confusion/);
  });

  it("explains a secret used for an RS256 token", async () => {
    const o = await ok({ token: rs.token, key: "some-shared-secret" });
    expect(o.valid).toBe(false);
    expect(o.verification.reasons[0]).toMatch(/public-key/);
  });

  it("refuses private PEM keys without echoing them", async () => {
    const r = await run({
      token: rs.token,
      key: "-----BEGIN PRIVATE KEY-----\nSECRETMATERIAL\n-----END PRIVATE KEY-----",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("private_key");
      expect(JSON.stringify(r.error)).not.toContain("SECRETMATERIAL");
    }
  });

  it("uses the only key of a JWKS, and refuses to guess between several", async () => {
    const jwk = JSON.parse(rs.key);
    const o = await ok({ token: rs.token, key: JSON.stringify({ keys: [jwk] }) });
    expect(o.verification.signatureValid).toBe(true);
    const two = { keys: [jwk, { ...jwk, kid: "other" }] };
    const o2 = await ok({ token: rs.token, key: JSON.stringify(two) });
    expect(o2.verification.signatureValid).toBe(false);
    expect(o2.verification.reasons[0]).toMatch(/no kid/);
  });

  it("flags alg none and missing exp", async () => {
    const o = await ok({ token: "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.", key: "x" });
    expect(o.valid).toBe(false);
    expect(o.warnings.join(" ")).toMatch(/"none"/);
    expect(o.warnings.join(" ")).toMatch(/never expires/);
  });

  it("warns about short HMAC secrets (RFC 7518 §3.2)", async () => {
    const o = await ok({ token: hs.token, key: "short" });
    expect(o.verification.signatureValid).toBe(false);
    expect(o.warnings.join(" ")).toMatch(/5 bytes/);
  });

  it("caps clock skew at one hour", async () => {
    const r = await run({ token: hs.token, clockSkewSec: 99999 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("invalid_input");
  });
});
