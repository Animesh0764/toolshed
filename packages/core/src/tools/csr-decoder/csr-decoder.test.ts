import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { DEMO_CSR, VECTORS } from "./vectors";

const run = (csr: string) => runTool(tool, { csr }, createFixedContext());

describe("csr-decoder", () => {
  it("rejects empty input, private keys and certificates with a hint", async () => {
    for (const csr of [
      "",
      "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----",
      "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----",
      "not base64 !!",
    ]) {
      const r = await run(csr);
      expect(r.ok, csr.slice(0, 20)).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  for (const v of VECTORS)
    it(v.name, async () => {
      const r = await run(v.csr);
      if (!r.ok) throw new Error(r.error.message);
      expect(r.output).toMatchObject(v.expected);
    });

  it("detects a tampered CSR", async () => {
    // Flip one character inside the subject (O=Demo → O=Demp): the signature no longer matches.
    const tampered = DEMO_CSR.ec.replace("BERlbW8w", "BERlbXAw");
    const r = await run(tampered);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.output).toMatchObject({ signatureValid: false, valid: false });
  });

  it("accepts the base64 body without PEM lines", async () => {
    const body = DEMO_CSR.ec.replace(/-----[A-Z ]+-----/g, "");
    const r = await run(body);
    expect(r.ok && (r.output as { commonName: string }).commonName).toBe("shop.example.in");
  });
});
