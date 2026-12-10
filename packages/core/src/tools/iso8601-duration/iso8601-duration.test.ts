import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { iso: string; totalSeconds: number; exact: boolean; end: string; warnings: string[]; human: string; clock: string };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (duration: string, start = "") => {
  const r = await run({ duration, start });
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("iso8601-duration", () => {
  it("rejects empty and malformed input with a hint", async () => {
    for (const d of ["", "P", "PT", "P1H", "1 fortnight", "P1DT"]) {
      const r = await run({ duration: d });
      expect(r.ok, d).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("tells months from minutes by the T", async () => {
    expect((await out("P1M")).human).toBe("1 month");
    expect((await out("PT1M")).totalSeconds).toBe(60);
  });

  it("accepts fractions with a dot or comma, and negative durations", async () => {
    expect((await out("PT0,5S")).totalSeconds).toBe(0.5);
    expect((await out("PT1.5H")).totalSeconds).toBe(5400);
    const n = await out("-PT15M", "2026-01-01T00:00:00Z");
    expect(n.totalSeconds).toBe(-900);
    expect(n.end).toBe("2025-12-31T23:45:00.000Z");
    expect(n.clock).toBe("-00:15:00");
  });

  it("warns about fractions in a non-final unit and weeks mixed with days", async () => {
    expect((await out("PT1.5H30M")).warnings.join()).toMatch(/fraction/);
    expect((await out("P1W2D")).warnings.join()).toMatch(/weeks/);
  });

  it("clamps month addition to the end of the month, including leap years", async () => {
    expect((await out("P1M", "2028-01-31T12:00:00Z")).end).toBe("2028-02-29T12:00:00.000Z");
    expect((await out("P1Y", "2028-02-29T00:00:00Z")).end).toBe("2029-02-28T00:00:00.000Z");
  });

  it("reads human text and clock times", async () => {
    expect((await out("2 days 4 hours")).iso).toBe("P2DT4H");
    expect((await out("1h 30m")).iso).toBe("PT1H30M");
    expect((await out("1:02:03")).totalSeconds).toBe(3723);
  });

  it("seconds → ISO → seconds round-trips", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 10_000_000 }), async (n) => {
        const a = await out(String(n));
        const b = await out(a.iso);
        expect(b.totalSeconds).toBe(n);
      }),
      { numRuns: 100 },
    );
  });
});
