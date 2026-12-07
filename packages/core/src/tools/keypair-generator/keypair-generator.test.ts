import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calculateJwkThumbprint } from "jose";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { jwkThumbprint } from "./index";
import { RFC7638_EXAMPLE } from "./vectors";

type Out = {
  privateKeyPem: string;
  publicKeyPem: string;
  publicJwk: string;
  privateJwk: string;
  jwks: string;
  sshPublicKey: string;
  thumbprint: string;
};
const gen = async (algorithm: string) => {
  const r = await runTool(tool, { algorithm, comment: "t@x" }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const hasSshKeygen = spawnSync("ssh-keygen", ["-?"]).status !== null;

describe("keypair-generator", () => {
  it("RFC 7638 §3.1 thumbprint vector", async () => {
    expect(await jwkThumbprint(RFC7638_EXAMPLE.jwk)).toBe(RFC7638_EXAMPLE.thumbprint);
  });

  for (const algorithm of ["ed25519", "ecdsa-p256", "ecdsa-p384", "ecdsa-p521", "rsa-2048"]) {
    it(`${algorithm}: PEM keys sign/verify in node:crypto; JWK, thumbprint and SSH agree`, { timeout: 30_000 }, async () => {
      const o = await gen(algorithm);
      const priv = createPrivateKey(o.privateKeyPem);
      const pub = createPublicKey(o.publicKeyPem);
      const hash = algorithm === "ed25519" ? null : "sha256";
      const sig = sign(hash, Buffer.from("hello"), priv);
      expect(verify(hash, Buffer.from("hello"), pub, sig)).toBe(true);
      // The JWK is the same key as the PEM.
      const jwk = JSON.parse(o.publicJwk);
      const fromJwk = createPublicKey({ key: jwk, format: "jwk" });
      expect(fromJwk.export({ type: "spki", format: "pem" }).toString().trim()).toBe(o.publicKeyPem);
      expect(o.thumbprint).toBe(await calculateJwkThumbprint(jwk));
      expect(jwk.kid).toBe(o.thumbprint);
      expect(JSON.parse(o.jwks).keys[0].d).toBeUndefined();
      expect(JSON.parse(o.privateJwk).d).toBeTruthy();
      if (hasSshKeygen && algorithm !== "ed25519") {
        const dir = mkdtempSync(join(tmpdir(), "kp-"));
        writeFileSync(join(dir, "pub.pem"), `${o.publicKeyPem}\n`);
        const r = spawnSync("ssh-keygen", ["-i", "-m", "PKCS8", "-f", join(dir, "pub.pem")], { encoding: "utf8" });
        expect(r.stdout.trim()).toBe(o.sshPublicKey.replace(/ t@x$/, ""));
      }
      if (hasSshKeygen) {
        const dir = mkdtempSync(join(tmpdir(), "kp-"));
        writeFileSync(join(dir, "id.pub"), `${o.sshPublicKey}\n`);
        expect(spawnSync("ssh-keygen", ["-l", "-f", join(dir, "id.pub")]).status).toBe(0);
      }
    });
  }

  it("two runs give different keys", async () => {
    expect((await gen("ed25519")).privateKeyPem).not.toBe((await gen("ed25519")).privateKeyPem);
  });
});
