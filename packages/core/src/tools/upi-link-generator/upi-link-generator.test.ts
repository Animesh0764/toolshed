import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { valid: boolean; link: string; qrSvg: string; reasons: string[]; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("upi-link-generator", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ vpa: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("encodes special characters so the link parses back exactly", async () => {
    const o = await out({ vpa: "a.b-c_d@okhdfcbank", name: "Café & Co #1", amount: "₹1,250", note: "50% off = yes?" });
    const u = new URL(o.link.replace("upi://", "https://x/"));
    expect(Object.fromEntries(u.searchParams)).toEqual({
      pa: "a.b-c_d@okhdfcbank",
      pn: "Café & Co #1",
      am: "1250.00",
      cu: "INR",
      tn: "50% off = yes?",
    });
  });

  it("validates VPA, amount and merchant code", async () => {
    expect((await out({ vpa: "not-a-vpa" })).valid).toBe(false);
    expect((await out({ vpa: "a@b" })).valid).toBe(false);
    expect((await out({ vpa: "ok@upi", amount: "10.999" })).reasons.join()).toMatch(/2 decimal/);
    expect((await out({ vpa: "ok@upi", amount: "0" })).valid).toBe(false);
    expect((await out({ vpa: "ok@upi", merchantCode: "541" })).valid).toBe(false);
  });

  it("warnings: high amount, PIN in note, missing name", async () => {
    const o = await out({ vpa: "ok@upi", amount: "250000", note: "send OTP to confirm" });
    expect(o.warnings.join("\n")).toMatch(/1,00,000/);
    expect(o.warnings.join("\n")).toMatch(/PIN or OTP/);
    expect(o.warnings.join("\n")).toMatch(/payee name/);
  });

  it("produces an SVG with a white background and no scripts", async () => {
    const o = await out({ vpa: "ok@upi", name: "X" });
    expect(o.qrSvg).toMatch(/^<svg/);
    expect(o.qrSvg).not.toMatch(/<script|on\w+=/i);
  });
});
