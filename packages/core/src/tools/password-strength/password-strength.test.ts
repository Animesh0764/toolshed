import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { score: number; patterns: string[]; feedback: string[]; crackTimes: { time: string }[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("password-strength", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ password: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("ranks common, patterned and random passwords sensibly", async () => {
    expect((await out({ password: "password" })).score).toBe(0);
    expect((await out({ password: "qwertyuiop" })).score).toBe(0);
    expect((await out({ password: "k8#Lp2!vQz9@" })).score).toBe(4);
  });

  it("never reveals the password in the output", async () => {
    const r = await run({ password: "SentinelHorse42!" });
    expect(JSON.stringify(r).toLowerCase()).not.toMatch(/sentinel|horse/);
  });

  it("four crack-time scenarios", async () => {
    expect((await out({ password: "abc" })).crackTimes).toHaveLength(4);
  });
});
