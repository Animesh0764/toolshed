import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { DEMO_KEYS, VECTORS } from "./vectors";

type K = { kid: string; type: string; private: boolean; jwk: string; publicJwk: string; pem: string; publicPem: string };
const run = (key: string) => runTool(tool, { key }, createFixedContext());
const keys = async (key: string) => {
  const r = await run(key);
  if (!r.ok) throw new Error(r.error.message);
  return (r.output as { keys: K[]; warnings: string[] }).keys;
};

describe("jwk-pem-converter", () => {
  it("rejects empty, malformed, symmetric and encrypted input with a hint", async () => {
    for (const k of [
      "",
      "{oops",
      '{"kty":"oct","k":"AAAA"}',
      "-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ENCRYPTED PRIVATE KEY-----",
      "plain text",
    ]) {
      const r = await run(k);
      expect(r.ok, k.slice(0, 20)).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  for (const v of VECTORS)
    it(v.name, async () => {
      const [k] = await keys(v.input);
      if (v.expectedKid) expect(k?.kid).toBe(v.expectedKid);
      if (v.expectedPublicPem) expect(k?.publicPem).toBe(v.expectedPublicPem);
    });

  it("round-trips JWK → PEM → JWK with the same thumbprint", async () => {
    const [a] = await keys(DEMO_KEYS.ecSec1);
    const [b] = await keys(a?.jwk as string);
    const [c] = await keys(b?.pem as string);
    expect(c?.kid).toBe(a?.kid);
    expect(JSON.parse(c?.jwk as string).d).toBe(JSON.parse(a?.jwk as string).d);
  });

  it("converts every key in a JWKS and keeps kid", async () => {
    const pub = JSON.parse((await keys(DEMO_KEYS.ecSec1))[0]?.publicJwk as string);
    const jwks = JSON.stringify({ keys: [{ ...pub, kid: "a" }, { ...JSON.parse(DEMO_KEYS.rfc7517Rsa) }] });
    const ks = await keys(jwks);
    expect(ks.map((k) => k.type)).toEqual(["EC P-256", "RSA 2048-bit"]);
    expect(JSON.parse(ks[0]?.jwk as string).kid).toBe("a");
  });

  it("warns about small RSA keys and private keys", async () => {
    const r = await run(DEMO_KEYS.rsaPkcs1Private);
    const w = r.ok ? (r.output as { warnings: string[] }).warnings.join(" ") : "";
    expect(w).toMatch(/1024-bit is below/);
    expect(w).toMatch(/private key/);
  });
});
