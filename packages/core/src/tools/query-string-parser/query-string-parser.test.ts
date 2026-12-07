import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  mode: string;
  result: string;
  params: { key: string; value: string }[];
  cleanUrl: string | null;
  warnings: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("query-string-parser", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("params agree with URLSearchParams", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.string({ minLength: 1 }), fc.string()), { minLength: 1, maxLength: 6 }),
        async (pairs) => {
          const usp = new URLSearchParams(pairs);
          const o = await out({ text: `?${usp.toString()}` });
          return JSON.stringify(o.params.map((p) => [p.key, p.value])) === JSON.stringify([...usp]);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("build → parse round-trips nested objects in every array format", async () => {
    const value = { q: "a b&c", n: "1", tags: ["x", "y"], sort: { by: "price", dir: "asc" } };
    for (const arrayFormat of ["repeat", "brackets", "comma", "index"]) {
      const qs = (await out({ text: JSON.stringify(value), arrayFormat })).result;
      const back = JSON.parse((await out({ text: `?${qs}`, arrayFormat })).result);
      expect(back, `${arrayFormat}: ${qs}`).toEqual(value);
    }
  });

  it("indexed nested arrays", async () => {
    expect(JSON.parse((await out({ text: "items[0][id]=7&items[0][qty]=2&items[1][id]=8" })).result)).toEqual({
      items: [{ id: "7", qty: "2" }, { id: "8" }],
    });
  });

  it("ignores prototype-pollution keys", async () => {
    const o = await out({ text: "?__proto__[admin]=1&a[constructor][prototype][x]=1&ok=1" });
    expect(JSON.parse(o.result)).toEqual({ ok: "1" });
    expect(o.warnings.join()).toMatch(/prototype-pollution/);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it("warns about repeated keys and double encoding", async () => {
    const o = await out({ text: "?id=1&id=2&x=%2520" });
    expect(o.warnings.join("\n")).toMatch(/Repeated keys: id/);
    expect(o.warnings.join("\n")).toMatch(/double-encoded/);
  });

  it("clean URL keeps everything else byte for byte", async () => {
    const o = await out({ text: "https://a.dev/p?x=%2F&gclid=abc&y=1#top" });
    expect(o.cleanUrl).toBe("https://a.dev/p?x=%2F&y=1#top");
  });

  it("errors on URLs without a query", async () => {
    expect((await run({ text: "https://a.dev/p" })).ok).toBe(false);
  });
});
