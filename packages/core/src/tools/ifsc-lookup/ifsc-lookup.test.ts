import { describe, expect, it } from "vitest";
import { createContext, createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  valid: boolean;
  bank: string | null;
  branch: { branch: string; micr: string | null; payments: string } | null;
  reasons: string[];
  warnings: string[];
};
const withFetch = (f: typeof fetch) => createContext({ fetch: f });
const out = async (input: Record<string, unknown>, ctx = createFixedContext()) => {
  const r = await runTool(tool, input, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("ifsc-lookup", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { ifsc: "" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("format rules", async () => {
    expect((await out({ ifsc: "HDFC000001", lookup: false })).reasons[0]).toMatch(/11 characters/);
    expect((await out({ ifsc: "HD1C0000001", lookup: false })).valid).toBe(false);
    expect((await out({ ifsc: "HDFC1000001", lookup: false })).reasons[0]).toMatch(/5th character/);
    expect((await out({ ifsc: "ZZZZ0ABC123", lookup: false })).warnings.join()).toMatch(/offline list/);
  });

  it("online lookup: found, 404, failure, and no network", async () => {
    const found = (async (url: string) => {
      expect(url).toBe("https://ifsc.razorpay.com/HDFC0000001");
      return new Response(
        JSON.stringify({
          BANK: "HDFC Bank",
          BRANCH: "SANDOZ HOUSE",
          ADDRESS: "Worli",
          CITY: "MUMBAI",
          DISTRICT: "MUMBAI",
          STATE: "MAHARASHTRA",
          MICR: "400240002",
          NEFT: true,
          RTGS: true,
          IMPS: true,
          UPI: true,
        }),
      );
    }) as typeof fetch;
    const o = await out({ ifsc: "HDFC0000001" }, withFetch(found));
    expect(o.branch).toEqual({
      branch: "SANDOZ HOUSE",
      address: "Worli",
      city: "MUMBAI",
      state: "MAHARASHTRA",
      micr: "400240002",
      payments: "NEFT, RTGS, IMPS, UPI",
    });
    const missing = await out(
      { ifsc: "HDFC0999999" },
      withFetch((async () => new Response("Not Found", { status: 404 })) as typeof fetch),
    );
    expect([missing.valid, missing.reasons[0]]).toEqual([false, expect.stringMatching(/No branch/)]);
    const down = await out(
      { ifsc: "HDFC0000001" },
      withFetch((async () => Promise.reject(new TypeError("offline"))) as typeof fetch),
    );
    expect([down.valid, down.warnings[0]]).toEqual([true, expect.stringMatching(/lookup failed/)]);
    expect((await out({ ifsc: "HDFC0000001" })).warnings[0]).toMatch(/network access is off/);
  });

  it("no request for an invalid format", async () => {
    let called = false;
    await out(
      { ifsc: "BAD" },
      withFetch((async () => {
        called = true;
        return new Response("{}");
      }) as typeof fetch),
    );
    expect(called).toBe(false);
  });
});
