import { generateKeyPairSync } from "node:crypto";
import { CompactSign, importPKCS8 } from "jose";
import { describe, expect, it } from "vitest";
import { createContext, createFixedContext, FIXED_NOW } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  valid: boolean;
  signatureValid: boolean | null;
  kid: string | null;
  sources: string[];
  reasons: string[];
  warnings: string[];
};

async function makeToken(claims: object, kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = await importPKCS8(privateKey.export({ type: "pkcs8", format: "pem" }).toString(), "ES256");
  const token = await new CompactSign(new TextEncoder().encode(JSON.stringify(claims)))
    .setProtectedHeader({ alg: "ES256", kid })
    .sign(key);
  return { token, jwk: { ...publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" } };
}
const now = Math.floor(FIXED_NOW.getTime() / 1000);
const claims = { iss: "https://id.example.com", aud: "api", sub: "u1", exp: now + 600 };

function mockFetch(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(String(url));
    const body = routes[String(url)];
    return body === undefined
      ? new Response("nope", { status: 404 })
      : new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}
const run = (input: Record<string, unknown>, fetchFn?: typeof fetch) =>
  runTool(tool, input, createContext({ now: () => new Date(FIXED_NOW), ...(fetchFn ? { fetch: fetchFn } : {}) }));

describe("jwks-verify", () => {
  it("rejects empty input with hints", async () => {
    for (const input of [
      { token: "", jwks: "{}" },
      { token: "a.b.c", jwks: "" },
    ]) {
      const r = await run(input);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("follows OIDC discovery and picks the key by kid", async () => {
    const a = await makeToken(claims, "k2");
    const other = await makeToken(claims, "k1");
    const { f, calls } = mockFetch({
      "https://id.example.com/.well-known/openid-configuration": {
        issuer: "https://id.example.com",
        jwks_uri: "https://id.example.com/keys.json",
      },
      "https://id.example.com/keys.json": { keys: [other.jwk, a.jwk] },
    });
    const r = await run({ token: a.token, jwks: "https://id.example.com", issuer: "https://id.example.com", audience: "api" }, f);
    expect(r.ok && (r.output as Out)).toMatchObject({ valid: true, kid: "k2" });
    expect(calls).toEqual(["https://id.example.com/.well-known/openid-configuration", "https://id.example.com/keys.json"]);
  });

  it("direct JWKS URL, HTTP errors, and no network", async () => {
    const a = await makeToken(claims, "k1");
    const { f } = mockFetch({ "https://id.example.com/.well-known/jwks.json": { keys: [a.jwk] } });
    expect((await run({ token: a.token, jwks: "https://id.example.com/.well-known/jwks.json" }, f)).ok).toBe(true);
    const bad = await run({ token: a.token, jwks: "https://id.example.com/certs" }, f);
    expect(!bad.ok && bad.error.code).toBe("network_error");
    const off = await run({ token: a.token, jwks: "https://id.example.com/certs" });
    expect(!off.ok && off.error.code).toBe("network_disabled");
  });

  it("security checks: unknown kid, HS256, missing audience, private keys", async () => {
    const a = await makeToken(claims, "gone");
    const b = await makeToken(claims, "other");
    const o = (await run({ token: a.token, jwks: JSON.stringify({ keys: [{ ...b.jwk, d: "x" }] }) })).ok;
    expect(o).toBe(true);
    const r = await run({ token: a.token, jwks: JSON.stringify({ keys: [{ ...b.jwk, d: "x" }] }) });
    const out = r.ok ? (r.output as Out) : undefined;
    expect(out?.valid).toBe(false);
    expect(out?.reasons.join()).toMatch(/kid/);
    expect(out?.warnings.join()).toMatch(/private key material/);
    expect(out?.warnings.join()).toMatch(/audience/);
    const hs = "eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJ4In0.abc";
    const h = await run({ token: hs, jwks: JSON.stringify({ keys: [b.jwk] }) });
    expect(h.ok && (h.output as Out).reasons[0]).toMatch(/HMAC/);
  });

  it("works at build time without fetch when the JWKS is pasted", async () => {
    const a = await makeToken(claims, "k1");
    const r = await runTool(tool, { token: a.token, jwks: JSON.stringify({ keys: [a.jwk] }) }, createFixedContext());
    expect(r.ok && (r.output as Out).valid).toBe(true);
  });
});
