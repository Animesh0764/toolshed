import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  valid: boolean;
  vpa: string;
  handle: string;
  app: string | null;
  mobileNumberId: boolean;
  reasons: string[];
  warnings: string[];
};
const run = (vpa: string) => runTool(tool, { vpa }, createFixedContext());
const out = async (vpa: string) => {
  const r = await run(vpa);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("upi-vpa-validator", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("  ");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("recognises handles case-insensitively and lowercases the ID", async () => {
    const o = await out("Shop@OKICICI");
    expect(o).toMatchObject({ valid: true, vpa: "shop@okicici", handle: "okicici", app: "Google Pay" });
    expect(o.warnings.join()).toMatch(/case-insensitive/);
  });

  it("reports unknown handles as unknown, not invalid", async () => {
    const o = await out("asha@somebank");
    expect(o.valid).toBe(true);
    expect(o.app).toBeNull();
    expect(o.warnings.join()).toMatch(/isn't in this tool's list/);
  });

  it("rejects bad characters, missing parts and extra @", async () => {
    expect((await out("asha rao@ybl")).valid).toBe(false);
    expect((await out("a@ybl")).valid).toBe(false);
    expect((await out("asha@")).valid).toBe(false);
    expect((await out("asha@ybl@ibl")).valid).toBe(false);
    expect((await out("asharao")).reasons[0]).toMatch(/exactly one @/);
    expect((await out("asha@1bank")).valid).toBe(false);
  });

  it("flags mobile-number IDs, with or without 91", async () => {
    expect((await out("9876543210@ybl")).mobileNumberId).toBe(true);
    expect((await out("919876543210@paytm")).mobileNumberId).toBe(true);
    expect((await out("1234567890@ybl")).mobileNumberId).toBe(false);
  });

  it("reads the payee from a pasted upi://pay link", async () => {
    const o = await out("upi://pay?pa=shop%40okaxis&pn=Shop&am=10.00");
    expect(o).toMatchObject({ valid: true, vpa: "shop@okaxis", app: "Google Pay" });
  });
});
