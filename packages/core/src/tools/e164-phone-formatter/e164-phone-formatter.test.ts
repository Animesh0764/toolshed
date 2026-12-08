import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Row = { input: string; valid: boolean; e164: string; international: string; national: string; type: string; reason: string };
type Out = { summary: string; e164: string; rows: Row[]; warnings: string[] };
const run = (numbers: string, country = "IN") => runTool(tool, { numbers, country }, createFixedContext());
const out = async (numbers: string, country = "IN") => {
  const r = await run(numbers, country);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const one = async (n: string, country = "IN") => (await out(n, country)).rows[0] as Row;

describe("e164-phone-formatter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run(" \n ");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("normalises every common way of writing an Indian mobile", async () => {
    for (const n of ["9876543210", "09876543210", "+91 98765 43210", "91-98765-43210", "0091 9876543210", "(+91) 98765-43210"])
      expect((await one(n)).e164, n).toBe("+919876543210");
  });

  it("classifies Indian numbers honestly", async () => {
    expect((await one("9876543210")).type).toBe("mobile");
    expect((await one("8023456789")).type).toBe("mobile or landline");
    expect(await one("022 2345 6789")).toMatchObject({
      e164: "+912223456789",
      international: "+91 22 2345 6789",
      type: "landline",
    });
    expect(await one("1800 123 4567")).toMatchObject({ e164: "+9118001234567", type: "toll-free" });
    expect((await one("98765 4321")).reason).toMatch(/10 digits/);
    expect((await one("0123456789")).valid).toBe(false); // 9 digits after the trunk 0
  });

  it("handles North American numbers fully", async () => {
    expect(await one("+1 (415) 555-2671")).toMatchObject({ e164: "+14155552671", national: "(415) 555-2671" });
    expect(await one("1 415 555 2671", "US")).toMatchObject({ e164: "+14155552671" });
    expect((await one("+1 115 555 2671")).valid).toBe(false); // area code can't start with 1
  });

  it("checks other countries by calling code and length", async () => {
    expect(await one("+44 20 7946 0958")).toMatchObject({ valid: true, e164: "+442079460958" });
    expect(await one("+971 50 123 4567")).toMatchObject({ valid: true, e164: "+971501234567" });
    expect(await one("020 7946 0958", "GB")).toMatchObject({ e164: "+442079460958" });
    expect((await one("+999 123456")).reason).toMatch(/not recognised/);
    expect((await one("+91 98765432101234567")).valid).toBe(false);
  });

  it("drops extensions, rejects letters and counts duplicates", async () => {
    const o = await out("98765 43210 ext 5\n+919876543210\n1-800-FLOWERS");
    expect(o.e164).toBe("+919876543210\n+919876543210");
    expect(o.rows[2]?.reason).toMatch(/letters/);
    expect(o.warnings.join(" ")).toMatch(/Extensions were dropped/);
    expect(o.warnings.join(" ")).toMatch(/1 duplicate number/);
  });
});
