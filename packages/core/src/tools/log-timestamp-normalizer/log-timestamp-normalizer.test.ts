import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { output: string; warnings: string[]; formats: { format: string }[] };
const run = (logs: string, extra: Record<string, unknown> = {}) => runTool(tool, { logs, ...extra }, createFixedContext());
const out = async (logs: string, extra: Record<string, unknown> = {}) => {
  const r = await run(logs, extra);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const one = async (line: string, extra: Record<string, unknown> = {}) => (await out(line, extra)).output;

describe("log-timestamp-normalizer", () => {
  it("rejects empty input and bad time zones with hints", async () => {
    for (const r of [await run(" \n"), await run("x", { sourceTimeZone: "Mars/Base" })]) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("each format", async () => {
    expect(await one("2026-03-01T10:00:00+05:30 a")).toBe("2026-03-01T04:30:00Z a");
    expect(await one("2026-03-01T10:00:00.123456789Z a")).toBe("2026-03-01T10:00:00.123456789Z a");
    expect(await one("Tue, 03 Mar 2026 10:00:00 GMT")).toBe("2026-03-03T10:00:00Z");
    expect(await one("2026/03/01 10:00:00.5 started")).toBe("2026-03-01T10:00:00.5Z started");
    expect(await one("E0301 10:00:00.123456   1 main.go:42] boom")).toBe("E2026-03-01T10:00:00.123456Z   1 main.go:42] boom");
    expect(await one("1772359200 job done")).toBe("2026-03-01T10:00:00Z job done");
    expect(await one("1772359200123456 x")).toBe("2026-03-01T10:00:00.123456Z x");
    expect(await one("level=info time=1772359200 msg=ok")).toBe("level=info time=2026-03-01T10:00:00Z msg=ok");
  });

  it("ignores numbers that aren't timestamps", async () => {
    expect(await one("order 1234567890 shipped")).toBe("order 1234567890 shipped");
    expect(await one("id=9999999999 status=ok")).toBe("id=9999999999 status=ok");
    expect(await one("2026-13-45T99:00:00Z nope")).toBe("2026-13-45T99:00:00Z nope");
  });

  it("source zone with DST, target offsets and epoch output", async () => {
    expect(await one("2026-07-01 12:00:00 x", { sourceTimeZone: "America/New_York" })).toBe("2026-07-01T16:00:00Z x");
    expect(await one("2026-01-01 12:00:00 x", { sourceTimeZone: "America/New_York" })).toBe("2026-01-01T17:00:00Z x");
    expect(await one("2026-03-01T04:30:00Z", { output: "iso-offset", targetTimeZone: "Asia/Kolkata" })).toBe(
      "2026-03-01T10:00:00+05:30",
    );
    expect(await one("2026-03-01T04:30:00.25Z", { output: "epoch-ms" })).toBe("1772339400250");
    expect(await one('{"ts":1772359200}', { output: "epoch-ms" })).toBe('{"ts":1772359200000}');
  });

  it("sorting keeps continuation lines with their entry", async () => {
    const logs = "2026-03-01T10:00:02Z ERROR boom\n  at a()\n  at b()\n2026-03-01T10:00:01Z INFO start";
    expect((await out(logs, { sort: true })).output).toBe(
      "2026-03-01T10:00:01Z INFO start\n2026-03-01T10:00:02Z ERROR boom\n  at a()\n  at b()",
    );
    expect((await out(logs)).warnings.join()).toMatch(/aren't in time order/);
  });

  it("syslog uses the given year", async () => {
    expect(await one("Feb 29 10:00:00 host x", { year: 2028 })).toBe("2028-02-29T10:00:00Z host x");
  });
});
