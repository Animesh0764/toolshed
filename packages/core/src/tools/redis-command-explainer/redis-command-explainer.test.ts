import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { COMMANDS } from "./commands";
import tool from "./index";

type Out = { commands: { command: string; kind: string; warnings: string[]; usage: string }[]; unknown: string[] };
const out = async (commands: string) => {
  const r = await runTool(tool, { commands }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("redis-command-explainer", () => {
  it("rejects empty or comment-only input with a hint", async () => {
    const r = await runTool(tool, { commands: "# nothing\n\n" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("reference data is well-formed", () => {
    for (const [name, c] of Object.entries(COMMANDS)) {
      expect(name).toBe(name.toUpperCase());
      expect(c.complexity, name).toMatch(/^(O\(|Depends)/);
      expect(c.summary, name).toMatch(/\.$/);
    }
  });

  it("is case-insensitive, strips prompts and handles quoted args", async () => {
    const o = await out('redis:6380> set "my key" "a b" ex 10 nx\nlocalhost:6379> hgetall user:1');
    expect(o.commands.map((c) => c.command)).toEqual(["SET", "HGETALL"]);
    expect(o.commands[0]?.warnings).toEqual([]);
  });

  it("argument-specific warnings", async () => {
    const o = await out("SCAN 0 MATCH user:*\nLRANGE q 0 -1\nBLPOP jobs 0\nXADD events * type click\nFLUSHALL\nUNLINK big");
    expect(o.commands.map((c) => c.warnings.length)).toEqual([1, 1, 1, 1, 2, 0]);
    expect(o.commands[2]?.kind).toBe("write, blocking");
  });

  it("unknown commands are listed, containers keep their subcommand", async () => {
    const o = await out("CLUSTER INFO\nFOO bar\nCONFIG GET maxmemory");
    expect(o.unknown).toEqual(["CLUSTER INFO", "FOO"]);
    expect(o.commands[0]?.command).toBe("CONFIG GET");
  });
});
