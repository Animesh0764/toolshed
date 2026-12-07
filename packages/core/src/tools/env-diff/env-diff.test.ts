import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { valid: boolean; changed: { key: string; left: string; right: string }[]; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("env-diff", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ left: "", right: "A=1" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("masks values and fingerprints equal values identically", async () => {
    const o = await out({ left: "A=secret-one\nB=x", right: "A=secret-two\nB=y" });
    expect(o.changed.every((c) => !c.left.includes("secret") && !c.right.includes("secret"))).toBe(true);
    const same = await out({ left: "A=v1\nB=shared", right: "A=v2\nB=shared" });
    expect(same.changed.map((c) => c.key)).toEqual(["A"]);
  });

  it("never echoes values in warnings or errors when masked", async () => {
    const o = await out({ left: "A=' SECRET-SENTINEL'\nB=changeme", right: "A=SECRET-SENTINEL\nB=x" });
    expect(JSON.stringify(o)).not.toContain("SECRET-SENTINEL");
    expect(o.warnings.join()).toMatch(/whitespace/);
    expect(o.warnings.join()).toMatch(/Placeholder/);
    const r = await run({ left: 'A="SECRET-SENTINEL', right: "A=1" });
    expect(JSON.stringify(r)).not.toContain("SECRET-SENTINEL");
  });

  it("duplicate keys: last wins, with a warning", async () => {
    const o = await out({ left: "A=1\nA=2", right: "A=2", showValues: true });
    expect(o.changed).toEqual([]);
    expect(o.warnings.join()).toMatch(/defined twice/);
  });
});
