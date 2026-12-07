import { spawnSync } from "node:child_process";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { escapeText, FORMATS, unescapeText } from "./escape";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const hasPython = spawnSync("python3", ["-c", "1"]).status === 0;
const any = fc.string({ unit: "binary", maxLength: 30 });

describe("string-escape", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("every format round-trips (escape → unescape)", () => {
    for (const f of FORMATS) {
      if (f === "shell") continue; // covered by bash below (word splitting needs a shell)
      fc.assert(
        fc.property(any, (s) => unescapeText(escapeText(s, f), f) === s),
        { numRuns: 300 },
      );
    }
  });

  it("JSON matches JSON.stringify / JSON.parse", () => {
    fc.assert(
      fc.property(
        any,
        (s) => `"${escapeText(s, "json")}"` === JSON.stringify(s) && unescapeText(JSON.stringify(s).slice(1, -1), "json") === s,
      ),
      { numRuns: 300 },
    );
  });

  it("JavaScript literal evaluates back to the string", () => {
    fc.assert(
      fc.property(any, (s) => new Function(`return '${escapeText(s, "javascript")}'`)() === s),
      { numRuns: 300 },
    );
  });

  it("regex escape matches the string literally", () => {
    fc.assert(
      fc.property(any, (s) => new RegExp(`^${escapeText(s, "regex")}$`, "u").test(s) || /[\ud800-\udfff]/.test(s)),
      { numRuns: 300 },
    );
  });

  it.skipIf(!hasPython)("Python literal evaluates back to the string", () => {
    const samples = ["it's", "tab\tnew\nline", "back\\slash", "é✓😀", "\u0000\u0001\u007f", "\u2028"];
    for (const s of samples) {
      const r = spawnSync(
        "python3",
        ["-c", `import sys; sys.stdout.write(repr('${escapeText(s, "python")}' == ${JSON.stringify(s)}))`],
        { encoding: "utf8" },
      );
      expect(r.stdout, s).toBe("True");
    }
  });

  it("shell quoting survives bash", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 20 }).filter((s) => !s.includes("\0")),
        (s) => {
          const r = spawnSync("bash", ["-c", `printf '%s' ${escapeText(s, "shell")}`], { encoding: "utf8" });
          return r.stdout === s && unescapeText(escapeText(s, "shell"), "shell") === s;
        },
      ),
      { numRuns: 80 },
    );
  });

  it("decodes HTML entities and Go/Python escapes", () => {
    expect(unescapeText("&lt;b&gt;caf&#233; &amp; &#x1F600; &rupee;", "html")).toBe("<b>café & 😀 ₹");
    expect(unescapeText("\\101\\x42\\u0043\\U0001F600", "go")).toBe("ABC😀");
    expect(unescapeText("\\u{1F600}", "javascript")).toBe("😀");
  });

  it("reports invalid escapes", async () => {
    for (const [text, format] of [
      ["\\q", "javascript"],
      ["\\x4", "go"],
      ['bad"quote', "json"],
      ["end\\", "python"],
    ] as const) {
      expect((await run({ text, format, mode: "unescape" })).ok, `${format} ${text}`).toBe(false);
    }
  });
});
