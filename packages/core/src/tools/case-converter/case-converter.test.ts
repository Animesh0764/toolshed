import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { CASES, words } from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());

describe("case-converter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: " " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("word splitting", () => {
    expect(words("XMLHttpRequest")).toEqual(["XML", "Http", "Request"]);
    expect(words("IOError")).toEqual(["IO", "Error"]);
    expect(words("v2Api")).toEqual(["v2", "Api"]);
    expect(words("HTTP2Server")).toEqual(["HTTP2", "Server"]);
    expect(words("  über_größe--Straße ")).toEqual(["über", "größe", "Straße"]);
  });

  it("every case is a fixed point: converting its own output gives the same words", () => {
    // Single letters and letter+digit words are inherently ambiguous in Pascal case ("a","a" → "AA";
    // "a0","a0" → "A0A0" both read as acronyms). Digits are covered by the explicit cases above.
    const word = fc.stringMatching(/^[a-z]{2,7}$/);
    fc.assert(
      fc.property(
        fc.array(word, { minLength: 1, maxLength: 5 }),
        fc.constantFrom(...(Object.keys(CASES) as (keyof typeof CASES)[])),
        (ws, c) => {
          const once = CASES[c](ws);
          return CASES[c](words(once)) === once;
        },
      ),
      { numRuns: 500 },
    );
  });

  it("keeps indentation and blank lines", async () => {
    const r = await run({ text: "  fooBar\n\n  bazQux", to: "kebab" });
    expect(r.ok && (r.output as { result: string }).result).toBe("  foo-bar\n\n  baz-qux");
  });
});
