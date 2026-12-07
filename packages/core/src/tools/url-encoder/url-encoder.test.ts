import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { mode: string; result: string; warnings: string[] };
};

describe("url-encoder", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("round-trips any string in every scope", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ unit: "grapheme", minLength: 1 }),
        fc.constantFrom("component", "rfc3986", "form", "uri"),
        async (s, scope) => {
          const enc = await out({ text: s, mode: "encode", scope });
          const dec = await out({ text: enc.result, mode: "decode", scope });
          return dec.result === s;
        },
      ),
      { numRuns: 300 },
    );
  });

  it("matches the platform encoders", async () => {
    const s = "a b&c=d/é?!'()*~";
    expect((await out({ text: s, mode: "encode" })).result).toBe(encodeURIComponent(s));
    expect((await out({ text: s, mode: "encode", scope: "uri" })).result).toBe(encodeURI(s));
    expect((await out({ text: s, mode: "encode", scope: "form" })).result).toBe(
      new URLSearchParams({ a: s }).toString().slice(2),
    );
    expect((await out({ text: "!'()*", mode: "encode", scope: "rfc3986" })).result).toBe("%21%27%28%29%2A");
  });

  it("form decoding turns + into spaces; component keeps it and warns", async () => {
    expect((await out({ text: "a+b%26c", scope: "form" })).result).toBe("a b&c");
    const o = await out({ text: "a+b%26c" });
    expect(o.result).toBe("a+b&c");
    expect(o.warnings.join()).toMatch(/form scope/);
  });

  it("points at a malformed escape", async () => {
    const r = await run({ text: "ok\n100%_sure", mode: "decode" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect([r.error.code, r.error.line, r.error.column]).toEqual(["invalid_escape", 2, 4]);
  });

  it("explains Latin-1 escapes", async () => {
    const r = await run({ text: "caf%E9", mode: "decode" });
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect([r.error.code, r.error.column, r.error.hint]).toEqual(["invalid_utf8", 4, expect.stringContaining("Latin-1")]);
  });

  it("warns when encoding text that is already encoded", async () => {
    const o = await out({ text: "a%20b", mode: "encode" });
    expect(o.result).toBe("a%2520b");
    expect(o.warnings.join()).toMatch(/double-encode/);
  });
});
