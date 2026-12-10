import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { result: string; linesIn: number; linesOut: number; removedDuplicates: { line: string; count: number }[] };
const out = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("line-tools", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { text: "" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("dedupes case-insensitively, keeping the first spelling", async () => {
    const o = await out({ text: "Apple\napple\nAPPLE\nPear", ops: ["dedupe"], ignoreCase: true });
    expect(o.result).toBe("Apple\nPear");
    expect(o.removedDuplicates).toEqual([{ line: "Apple", count: 3 }]);
  });

  it("applies operations in a fixed order regardless of the order given", async () => {
    const a = await out({ text: "b\na\nc", ops: ["number", "sort", "reverse"] });
    const b = await out({ text: "b\na\nc", ops: ["reverse", "sort", "number"] });
    expect(a.result).toBe(b.result);
    expect(a.result).toBe("1. c\n2. b\n3. a");
  });

  it("sorts descending and by length", async () => {
    expect((await out({ text: "b\nccc\naa", ops: ["sort"], descending: true })).result).toBe("ccc\nb\naa");
    expect((await out({ text: "ccc\nb\naa", ops: ["sort-length"] })).result).toBe("b\naa\nccc");
  });

  it("shuffle keeps exactly the same lines", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.string({ maxLength: 5 }).filter((s) => !/[\r\n]/.test(s)),
          { minLength: 1, maxLength: 30 },
        ),
        async (arr) => {
          const text = arr.join("\n");
          if (!text) return;
          const o = await out({ text, ops: ["shuffle"] });
          const expected = text.split("\n");
          if (expected.length > 1 && expected[expected.length - 1] === "") expected.pop();
          expect(o.result.split("\n").sort()).toEqual(expected.sort());
        },
      ),
      { numRuns: 100 },
    );
  });

  it("dedupe is idempotent", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom("a", "b", "c", " a"), { minLength: 1, maxLength: 20 }), async (arr) => {
        const once = await out({ text: arr.join("\n"), ops: ["dedupe"] });
        const twice = await out({ text: once.result, ops: ["dedupe"] });
        expect(twice.result).toBe(once.result);
      }),
      { numRuns: 100 },
    );
  });
});
