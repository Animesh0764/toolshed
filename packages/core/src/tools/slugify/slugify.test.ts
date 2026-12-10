import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { slug: string; slugs: { slug: string }[]; duplicates: string[]; summary: string };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const slug = async (text: string, extra: Record<string, unknown> = {}) => {
  const r = await run({ text, ...extra });
  if (!r.ok) throw new Error(r.error.message);
  return (r.output as Out).slug;
};

describe("slugify", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: " \n " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("strips accents and spells out letters that don't decompose", async () => {
    expect(await slug("Straße Ærø Łódź")).toBe("strasse-aero-lodz");
    expect(await slug("Señor Café")).toBe("senor-cafe");
  });

  it("transliterates Devanagari with the inherent vowel and final-schwa rules", async () => {
    expect(await slug("कमल")).toBe("kamal");
    expect(await slug("भारत")).toBe("bharat");
    expect(await slug("नमस्ते")).toBe("namaste");
    expect(await slug("हिंदी २०२६")).toBe("hindi-2026");
  });

  it("joins apostrophes instead of splitting on them", async () => {
    expect(await slug("Don't Stop Believin’")).toBe("dont-stop-believin");
  });

  it("cuts long slugs at a word boundary and never ends with a separator", async () => {
    const s = await slug("one two three four five six seven", { maxLength: 15 });
    expect(s).toBe("one-two-three");
  });

  it("keeps the words when they are all stop words", async () => {
    expect(await slug("Of the And", { stopWords: true })).toBe("of-the-and");
  });

  it("reports duplicates and empty slugs", async () => {
    const r = await run({ text: "Hello World\nhello, world!\n🙂" });
    if (!r.ok) throw new Error(r.error.message);
    const o = r.output as Out;
    expect(o.duplicates).toEqual(["hello-world"]);
    expect(o.summary).toMatch(/1 line had no letters/);
  });

  it("always produces only [a-z0-9-] with no leading, trailing or doubled hyphens", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ maxLength: 60 }), async (t) => {
        if (!t.trim() || /[\r\n]/.test(t)) return;
        const s = await slug(t);
        expect(s).toMatch(/^([a-z0-9]+(-[a-z0-9]+)*)?$/);
      }),
      { numRuns: 200 },
    );
  });
});
