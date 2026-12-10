import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { bytes: number; decimal: string; binary: string; notes: string[]; transfer: { link: string; time: string }[] };
const run = (value: string, convention?: "si" | "binary") =>
  runTool(tool, convention ? { value, convention } : { value }, createFixedContext());
const bytes = async (value: string, convention?: "si" | "binary") => {
  const r = await run(value, convention);
  if (!r.ok) throw new Error(r.error.message);
  return (r.output as Out).bytes;
};

describe("byte-size-converter", () => {
  it("rejects empty and unreadable input with a hint", async () => {
    for (const v of ["", "lots", "5 parsecs"]) {
      const r = await run(v);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("reads SI, IEC, bits and words", async () => {
    expect(await bytes("1 kB")).toBe(1000);
    expect(await bytes("1 KiB")).toBe(1024);
    expect(await bytes("1KB")).toBe(1000);
    expect(await bytes("8 b")).toBe(1);
    expect(await bytes("1 Gbps")).toBe(125_000_000);
    expect(await bytes("2 gigabytes")).toBe(2e9);
    expect(await bytes("3 mebibytes")).toBe(3 * 1024 ** 2);
    expect(await bytes("2^20")).toBe(1048576);
    expect(await bytes("1,048,576")).toBe(1048576);
    expect(await bytes("4.7e9 B")).toBe(4.7e9);
  });

  it("binary convention changes only the ambiguous units", async () => {
    expect(await bytes("1 GB", "binary")).toBe(1024 ** 3);
    expect(await bytes("1 GiB", "si")).toBe(1024 ** 3);
    expect(await bytes("1 Gb", "binary")).toBe(125_000_000);
  });

  it("warns that lowercase kb is kilobits", async () => {
    const r = await run("64 kb");
    if (!r.ok) throw new Error(r.error.message);
    expect((r.output as Out).bytes).toBe(8000);
    expect((r.output as Out).notes.join()).toMatch(/kilobits/);
  });

  it("computes transfer times from bits", async () => {
    const r = await run("1 GB");
    if (!r.ok) throw new Error(r.error.message);
    expect((r.output as Out).transfer.find((t) => t.link === "1 Gbps")?.time).toBe("8 s");
  });
});
