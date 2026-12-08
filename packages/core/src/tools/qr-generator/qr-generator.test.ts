import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { payload: string; version: number; modules: number; qrSvg: string; terminal: string; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("qr-generator", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: " " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("uses the smallest version for the data and level (ISO/IEC 18004 byte capacities)", async () => {
    // Version 1 holds 17 bytes at L, 14 at M; version 2 holds 32 at L.
    expect((await out({ type: "text", text: "a".repeat(17), ecc: "L" })).version).toBe(1);
    expect((await out({ type: "text", text: "a".repeat(18), ecc: "L" })).version).toBe(2);
    expect((await out({ type: "text", text: "a".repeat(15), ecc: "M" })).version).toBe(2);
    const o = await out({ type: "text", text: "x", margin: 4 });
    expect(o.modules).toBe(21);
  });

  it("adds https:// to bare links and warns about http", async () => {
    expect((await out({ type: "url", text: "toolshed.co.in" })).payload).toBe("https://toolshed.co.in");
    expect((await out({ type: "url", text: "http://example.com" })).warnings.join()).toMatch(/isn't secure/);
  });

  it("builds Wi-Fi payloads with escaping, hidden networks and open networks", async () => {
    expect((await out({ type: "wifi", text: 'My "Net"', password: "a\\b,c;d", security: "WPA", hidden: true })).payload).toBe(
      'WIFI:T:WPA;S:My \\"Net\\";P:a\\\\b\\,c\\;d;H:true;;',
    );
    expect((await out({ type: "wifi", text: "Open", security: "nopass" })).payload).toBe("WIFI:T:nopass;S:Open;;");
    const r = await run({ type: "wifi", text: "Home", security: "WPA" });
    expect(r.ok).toBe(false);
  });

  it("builds tel and SMS payloads", async () => {
    expect((await out({ type: "phone", text: "+91 98765 43210" })).payload).toBe("tel:+919876543210");
    expect((await out({ type: "sms", text: "+91 98765 43210", message: "Hi" })).payload).toBe("SMSTO:+919876543210:Hi");
    expect((await out({ type: "phone", text: "98765 43210" })).warnings.join()).toMatch(/country code/);
  });

  it("returns SVG and a terminal rendering, and refuses oversized data", async () => {
    const o = await out({ type: "text", text: "नमस्ते ₹" });
    expect(o.qrSvg.startsWith("<svg")).toBe(true);
    expect(o.terminal).toMatch(/[█▀▄]/);
    const r = await run({ type: "text", text: "x".repeat(3000), ecc: "H" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("too_long");
  });
});
