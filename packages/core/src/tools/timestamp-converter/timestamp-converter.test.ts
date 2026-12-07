import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  detected: string;
  unixSeconds: number;
  unixMilliseconds: number;
  iso: string;
  zones: { time: string }[];
  warnings: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("timestamp-converter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ value: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("detects units by digit count", async () => {
    expect((await out({ value: "1733990400" })).detected).toBe("Unix seconds");
    expect((await out({ value: "1733990400123" })).detected).toBe("Unix milliseconds");
    expect((await out({ value: "1733990400123456" })).iso).toBe("2024-12-12T08:00:00.123456Z");
    expect((await out({ value: "1733990400123456789" })).iso).toBe("2024-12-12T08:00:00.123456789Z");
    expect((await out({ value: "1733990400.5" })).unixMilliseconds).toBe(1733990400500);
    expect((await out({ value: "0" })).iso).toBe("1970-01-01T00:00:00Z");
    expect((await out({ value: "-86400" })).iso).toBe("1969-12-31T00:00:00Z");
  });

  it("explicit unit overrides detection", async () => {
    expect((await out({ value: "1733990400", unit: "ms" })).iso).toBe("1970-01-21T01:39:50.400Z");
  });

  it("round-trips: seconds → ISO → seconds", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: -2_000_000_000, max: 32_000_000_000 }), async (n) => {
        const a = await out({ value: String(n), unit: "s" });
        const b = await out({ value: a.iso });
        return b.unixSeconds === n;
      }),
      { numRuns: 200 },
    );
  });

  it("parses offsets, RFC 2822 and now", async () => {
    expect((await out({ value: "2026-12-10T05:30:00+05:30" })).unixSeconds).toBe(1796860800);
    expect((await out({ value: "2026-12-10T05:30:00+0530" })).unixSeconds).toBe(1796860800);
    expect((await out({ value: "Thu, 10 Dec 2026 00:00:00 GMT" })).unixSeconds).toBe(1796860800);
    expect((await out({ value: "now" })).unixSeconds).toBe(1796860800);
  });

  it("local times use the input timezone, DST-aware", async () => {
    // New York: EDT (-04:00) in July, EST (-05:00) in December.
    expect((await out({ value: "2026-07-01 09:00", inputTimezone: "America/New_York" })).iso).toBe("2026-07-01T13:00:00Z");
    expect((await out({ value: "2026-12-01 09:00", inputTimezone: "America/New_York" })).iso).toBe("2026-12-01T14:00:00Z");
    // 02:30 on 2026-03-08 doesn't exist in New York (spring forward).
    const gap = await out({ value: "2026-03-08 02:30", inputTimezone: "America/New_York" });
    expect(gap.warnings.join()).toMatch(/doesn't exist/);
    expect(gap.iso).toBe("2026-03-08T07:30:00Z");
    // 01:30 on 2026-11-01 happens twice (fall back): the first (EDT) wins.
    expect((await out({ value: "2026-11-01 01:30", inputTimezone: "America/New_York" })).iso).toBe("2026-11-01T05:30:00Z");
  });

  it("rejects impossible dates and unknown zones", async () => {
    for (const input of [
      { value: "2026-02-30" },
      { value: "2026-12-10 25:00" },
      { value: "yesterday" },
      { value: "1", timezones: ["Mars/Base"] },
    ]) {
      const r = await run(input);
      expect(r.ok).toBe(false);
    }
  });

  it("warns about unit mistakes and 2038", async () => {
    expect((await out({ value: "1733990400", unit: "ms" })).warnings.join()).toMatch(/close to 1970/);
    expect((await out({ value: "1733990400123", unit: "s" })).warnings.join()).toMatch(/smaller unit/);
    expect((await out({ value: "2147483648" })).warnings.join()).toMatch(/2038/);
  });
});
