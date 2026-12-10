import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { CBC_VECTORS, GCM_VECTORS, OPENSSL_VECTORS } from "./vectors";

type Out = { output: string; hex: string; parts: { part: string; hex: string }[]; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("aes-encrypt-decrypt", () => {
  it("rejects empty text, missing passphrase, bad key and missing IV with a hint", async () => {
    for (const input of [
      { text: "" },
      { text: "x" },
      { text: "x", format: "raw-key", key: "abcd" },
      { action: "decrypt", text: "00", format: "raw-key", key: "00".repeat(16) },
    ]) {
      const r = await run(input);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  for (const v of GCM_VECTORS)
    it(v.name, async () => {
      const o = await out({ format: "raw-key", key: v.key, iv: v.iv, cipher: "gcm", text: v.plaintext, inputHex: true });
      expect(o.hex).toBe(v.ciphertext + v.tag);
      const back = await out({
        action: "decrypt",
        format: "raw-key",
        key: v.key,
        iv: v.iv,
        cipher: "gcm",
        text: v.ciphertext + v.tag,
      });
      expect(back.hex).toBe(v.plaintext);
    });

  for (const v of CBC_VECTORS)
    it(v.name, async () => {
      const o = await out({ format: "raw-key", key: v.key, iv: v.iv, cipher: "cbc", text: v.plaintext, inputHex: true });
      expect(o.hex.slice(0, 32)).toBe(v.ciphertextFirstBlock);
    });

  for (const v of OPENSSL_VECTORS)
    it(v.name, async () => {
      const o = await out({
        action: "decrypt",
        format: "openssl",
        text: v.ciphertext,
        passphrase: v.passphrase,
        iterations: v.iterations,
      });
      expect(o.output).toBe(v.plaintext);
    });

  it("round-trips the passphrase format and fails on a wrong passphrase or a flipped byte", async () => {
    const enc = await out({ text: "नमस्ते 👋", passphrase: "a long passphrase here", iterations: 1000 });
    const dec = await out({ action: "decrypt", text: enc.output, passphrase: "a long passphrase here", iterations: 1000 });
    expect(dec.output).toBe("नमस्ते 👋");
    const wrong = await run({ action: "decrypt", text: enc.output, passphrase: "wrong passphrase!!", iterations: 1000 });
    expect(wrong.ok).toBe(false);
    const bytes = Uint8Array.from(atob(enc.output), (c) => c.charCodeAt(0));
    bytes[40] = (bytes[40] as number) ^ 1;
    const tampered = btoa(String.fromCharCode(...bytes));
    expect((await run({ action: "decrypt", text: tampered, passphrase: "a long passphrase here", iterations: 1000 })).ok).toBe(
      false,
    );
  });

  it("round-trips the OpenSSL format", async () => {
    const enc = await out({ format: "openssl", text: "hello", passphrase: "pw-pw-pw-pw-pw", iterations: 10000 });
    expect(enc.output.startsWith("U2FsdGVkX1")).toBe(true);
    const dec = await out({
      action: "decrypt",
      format: "openssl",
      text: enc.output,
      passphrase: "pw-pw-pw-pw-pw",
      iterations: 10000,
    });
    expect(dec.output).toBe("hello");
  });

  it("generates and reports an IV for raw-key encryption, and round-trips CTR", async () => {
    const key = "00".repeat(32);
    const enc = await out({ format: "raw-key", key, cipher: "ctr", text: "counter mode" });
    const iv = enc.parts.find((p) => p.part === "iv")?.hex as string;
    expect(iv).toHaveLength(32);
    expect(enc.warnings.join()).toMatch(/Generated a random IV/);
    const dec = await out({ action: "decrypt", format: "raw-key", key, cipher: "ctr", iv, text: enc.output });
    expect(dec.output).toBe("counter mode");
  });
});
