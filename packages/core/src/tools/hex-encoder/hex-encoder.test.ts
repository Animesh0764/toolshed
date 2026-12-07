import { spawnSync } from "node:child_process";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { parseHex } from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { result: string; binary: boolean; mode: string };
};
const hasXxd = spawnSync("xxd", ["-v"]).status !== null && spawnSync("bash", ["-c", "command -v xxd"]).status === 0;

describe("hex-encoder", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("every output style parses back to the same text", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 40 }),
        fc.constantFrom("plain", "spaced", "colon", "0x", "escaped", "c-array", "dump"),
        fc.boolean(),
        async (s, style, uppercase) => {
          const e = await out({ text: s, mode: "encode", style, uppercase });
          return Buffer.from(parseHex(e.result)).equals(Buffer.from(s, "utf8"));
        },
      ),
      { numRuns: 300 },
    );
  });

  it.skipIf(!hasXxd)("dump format matches xxd", async () => {
    for (const s of ["Hello, world! This is a longer line of text.", "é✓😀\t\n", "x"]) {
      const ours = (await out({ text: s, mode: "encode", style: "dump" })).result;
      const theirs = spawnSync("xxd", [], { input: Buffer.from(s, "utf8"), encoding: "utf8" }).stdout.trimEnd();
      expect(ours).toBe(theirs);
    }
  });

  it("auto mode and binary output", async () => {
    expect((await out({ text: "48 69" })).result).toBe("Hi");
    expect((await out({ text: "Hi" })).mode).toBe("encode");
    expect((await out({ text: "ff d8 ff e0" })).binary).toBe(true);
  });

  it("errors on odd length and bad digits", async () => {
    expect((await run({ text: "abc", mode: "decode" })).ok).toBe(false);
    expect((await run({ text: "zz", mode: "decode" })).ok).toBe(false);
  });
});
