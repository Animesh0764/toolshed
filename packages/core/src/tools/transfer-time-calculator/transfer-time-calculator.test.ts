import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { seconds: number; bitsPerSecond: number; bytes: number; notes: string[] };
const run = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("transfer-time-calculator", () => {
  it.each([
    ["100 Mbps", 100e6],
    ["100 mbps", 100e6],
    ["100 Mbit/s", 100e6],
    ["100 megabits per second", 100e6],
    ["12.5 MB/s", 100e6],
    ["1 Gbps", 1e9],
    ["500 kbps", 500e3],
  ])("reads %s as %d bps", async (speed, bps) => {
    expect((await run({ size: "1 GB", speed, overhead: 0 })).bitsPerSecond).toBe(bps);
  });

  it("1 GB at 100 Mbps is 80 s raw", async () => {
    expect((await run({ size: "1 GB", speed: "100 Mbps", overhead: 0 })).seconds).toBe(80);
  });

  it("time and speed modes invert each other", async () => {
    const t = await run({ size: "40 GB", speed: "20 Mbps", overhead: 10 });
    const s = await run({ solve: "speed", size: "40 GB", time: `${t.seconds}s`, overhead: 10 });
    expect(Math.round(s.bitsPerSecond)).toBe(20e6);
  });

  it.each([
    ["1:30:00", 5400],
    ["1h 30m", 5400],
    ["90 min", 5400],
    ["2 hrs", 7200],
    ["1.5 hours", 5400],
  ])("reads duration %s", async (time, sec) => {
    const o = await run({ solve: "size", speed: "8 Mbps", time, overhead: 0 });
    expect(o.bytes).toBe(sec * 1e6);
  });

  it("notes when a speed is read as bytes", async () => {
    expect((await run({ size: "1 GB", speed: "10 MB/s" })).notes.join(" ")).toMatch(/bytes per second/);
  });

  it("errors on missing units and bad durations", async () => {
    expect((await runTool(tool, { size: "1 GB", speed: "100" }, createFixedContext())).ok).toBe(false);
    expect((await runTool(tool, { solve: "speed", size: "1 GB", time: "soon" }, createFixedContext())).ok).toBe(false);
  });
});
