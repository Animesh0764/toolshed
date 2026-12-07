import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { DEMO_LEAF, DEMO_ROOT } from "./samples";

type Out = {
  valid: boolean;
  certificates: { key: string; signature: string }[];
  leaf: {
    subject: string;
    issuer: string;
    serial: string;
    notBefore: string;
    notAfter: string;
    sans: string[];
    sha256: string;
    sha1: string;
    keyUsage: string[];
    isCA: boolean | null;
  };
  reasons: string[];
  warnings: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const hasOpenssl = spawnSync("openssl", ["version"]).status === 0;

function makeCert(dir: string, keyArgs: string[], extra: string[] = []): string {
  const k = spawnSync("openssl", [...keyArgs.slice(0, 1), "-out", join(dir, "k.pem"), ...keyArgs.slice(1)], { encoding: "utf8" });
  if (k.status !== 0) throw new Error(k.stderr);
  const r = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-new",
      "-key",
      join(dir, "k.pem"),
      "-days",
      "30",
      "-subj",
      "/CN=test.example/O=T",
      ...extra,
      "-out",
      join(dir, "c.pem"),
    ],
    { encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(r.stderr);
  return readFileSync(join(dir, "c.pem"), "utf8");
}

describe("x509-decoder", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ pem: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("every field agrees with node:crypto X509Certificate", async () => {
    const o = await out({ pem: DEMO_LEAF });
    const x = new X509Certificate(DEMO_LEAF);
    expect(o.leaf.sha256).toBe(x.fingerprint256);
    expect(o.leaf.sha1).toBe(x.fingerprint);
    expect(o.leaf.serial.toUpperCase()).toBe(x.serialNumber.replace(/^0+(?=.)/, ""));
    expect(new Date(o.leaf.notBefore).getTime()).toBe(new Date(x.validFrom).getTime());
    expect(new Date(o.leaf.notAfter.split(" ")[0] as string).getTime()).toBe(new Date(x.validTo).getTime());
    expect(o.leaf.sans.map((s) => s.replace(/^IP:/, "IP Address:")).join(", ")).toBe(x.subjectAltName);
    expect(o.leaf.subject.split(", ").sort()).toEqual(x.subject.split("\n").sort());
    expect(o.leaf.isCA).toBe(x.ca);
    expect(o.leaf.keyUsage).toEqual(["digitalSignature"]);
  });

  it("verifies the chain signature, and catches a wrong order", async () => {
    expect((await out({ pem: `${DEMO_LEAF}\n${DEMO_ROOT}` })).reasons).toEqual([]);
    expect((await out({ pem: `${DEMO_ROOT}\n${DEMO_LEAF}` })).reasons.join()).toMatch(/out of order/);
  });

  it.skipIf(!hasOpenssl)(
    "RSA 2048/4096, ECDSA P-384, and self-signed signatures verify; key sizes match",
    { timeout: 60_000 },
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "x509-"));
      for (const [args, key] of [
        [["genrsa", "2048"], "RSA 2048-bit"],
        [["genrsa", "4096"], "RSA 4096-bit"],
        [["ecparam", "-name", "secp384r1", "-genkey", "-noout"], "ECDSA P-384"],
      ] as [string[], string][]) {
        const pem = makeCert(dir, args);
        const o = await out({ pem: `${pem}\n${pem}` }); // self-signed: verifies with its own key
        expect(o.certificates[0]?.key).toBe(key);
        expect(o.reasons.filter((r) => /signature/.test(r))).toEqual([]);
        expect(new X509Certificate(pem).fingerprint256).toBe((await out({ pem })).leaf.sha256);
      }
    },
  );

  it("a tampered certificate fails signature verification", async () => {
    // Flip one byte inside the leaf's TBS (in the serial number) and re-encode.
    const b64 = DEMO_LEAF.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
    const der = Buffer.from(b64, "base64");
    der[15] = (der[15] as number) ^ 1;
    const tampered = `-----BEGIN CERTIFICATE-----\n${der.toString("base64")}\n-----END CERTIFICATE-----`;
    const o = await out({ pem: `${tampered}\n${DEMO_ROOT}` });
    expect(o.reasons.join()).toMatch(/signature doesn't verify/);
  });

  it("wildcard rules", async () => {
    expect((await out({ pem: DEMO_LEAF, hostname: "x.acme.example" })).valid).toBe(true);
    expect((await out({ pem: DEMO_LEAF, hostname: "acme.example" })).valid).toBe(false);
    expect((await out({ pem: DEMO_LEAF, hostname: "10.0.0.7" })).valid).toBe(true);
  });

  it("refuses private keys and junk", async () => {
    const r = await run({ pem: "-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toMatch(/Private keys/);
    expect((await run({ pem: "hello" })).ok).toBe(false);
    expect((await run({ pem: "-----BEGIN CERTIFICATE-----\nMIIBAAAA\n-----END CERTIFICATE-----" })).ok).toBe(false);
  });
});
