import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { importSPKI, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { createFixedContext, FIXED_NOW } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { VECTORS } from "./vectors";

/** generateKeyPairSync with a runtime key type (its overloads need a literal). */
const genPair = generateKeyPairSync as unknown as (type: string, opts: object) => { privateKey: KeyObject; publicKey: KeyObject };

type Out = { token: string; payload: string; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("jwt-encoder", () => {
  it("rejects a missing key with a hint", async () => {
    const r = await run({ payload: "{}", key: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  for (const v of VECTORS)
    it(v.name, async () => {
      expect((await out({ payload: JSON.stringify(v.payload), key: v.secret, expiresIn: 0, issuedAt: false })).token).toBe(
        v.token,
      );
    });

  const pairs: [string, string, object][] = [
    ["RS256", "rsa", { modulusLength: 2048 }],
    ["PS384", "rsa", { modulusLength: 2048 }],
    ["ES256", "ec", { namedCurve: "P-256" }],
    ["ES384", "ec", { namedCurve: "P-384" }],
    ["ES512", "ec", { namedCurve: "P-521" }],
    ["EdDSA", "ed25519", {}],
  ];
  for (const [alg, type, opts] of pairs)
    it(`${alg}: verifies with the public key (jose)`, { timeout: 30_000 }, async () => {
      const { privateKey, publicKey } = genPair(type, opts);
      const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
      const o = await out({ payload: '{"sub":"u1"}', algorithm: alg, key: pem, kid: "k1" });
      const pub = await importSPKI(publicKey.export({ type: "spki", format: "pem" }).toString(), alg);
      const { payload, protectedHeader } = await jwtVerify(o.token, pub, { currentDate: FIXED_NOW });
      expect([payload.sub, payload.exp, protectedHeader.kid]).toEqual(["u1", 1796864400, "k1"]);
      // JWK private key works too
      const jwk = JSON.stringify(privateKey.export({ format: "jwk" }));
      expect((await out({ payload: "{}", algorithm: alg, key: jwk })).token.split(".")).toHaveLength(3);
    });

  it("guidance for wrong keys", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pub = await run({
      payload: "{}",
      algorithm: "ES256",
      key: publicKey.export({ type: "spki", format: "pem" }).toString(),
    });
    expect(!pub.ok && pub.error.message).toMatch(/public key/);
    const sec1 = await run({
      payload: "{}",
      algorithm: "ES256",
      key: privateKey.export({ type: "sec1", format: "pem" }).toString(),
    });
    expect(!sec1.ok && sec1.error.hint).toMatch(/openssl pkcs8/);
    const mismatch = await run({
      payload: "{}",
      algorithm: "RS256",
      key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    });
    expect(mismatch.ok).toBe(false);
  });

  it("warns on short HMAC secrets and missing exp; keeps explicit claims", async () => {
    const o = await out({ payload: '{"exp": 1, "iat": 2}', key: "short", expiresIn: 60 });
    expect(JSON.parse(o.payload)).toEqual({ exp: 1, iat: 2 });
    expect(o.warnings.join()).toMatch(/RFC 7518/);
    expect((await out({ payload: "{}", key: "x".repeat(32), expiresIn: 0 })).warnings.join()).toMatch(/never expires/);
  });

  it("rejects invalid JSON", async () => {
    expect((await run({ payload: "{bad", key: "k" })).ok).toBe(false);
    expect((await run({ payload: "[1]", key: "k" })).ok).toBe(false);
  });
});
