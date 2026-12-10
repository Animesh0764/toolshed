import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  words: number;
  lines: number;
  nonBlankLines: number;
  paragraphs: number;
  utf8Bytes: number;
  readingTime: string;
  tokensEstimate: number;
  limits: { limit: string; fits: boolean; used: number }[];
  topWords: { word: string; count: number }[];
};
const out = async (text: string) => {
  const r = await runTool(tool, { text }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("text-stats", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { text: "" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("counts CRLF, CR and LF line endings the same way", async () => {
    expect((await out("a\r\nb\rc\nd")).lines).toBe(4);
    expect((await out("a\n\n  \nb")).nonBlankLines).toBe(2);
  });

  it("gives reading time at 238 wpm", async () => {
    expect((await out(Array(238).fill("word").join(" "))).readingTime).toBe("1 min");
    expect((await out("one two three")).readingTime).toBe("1 sec");
  });

  it("counts non-Latin characters as about one token each", async () => {
    const latin = await out("a".repeat(400));
    const hindi = await out("क".repeat(100));
    expect(latin.tokensEstimate).toBe(100);
    expect(hindi.tokensEstimate).toBe(100);
  });

  it("checks the commit subject limit against the first line only", async () => {
    const o = await out(`${"x".repeat(50)}\n\n${"y".repeat(200)}`);
    const subject = o.limits.find((l) => l.limit.startsWith("Git"));
    expect(subject).toMatchObject({ used: 50, fits: true });
  });

  it("ranks frequent words, skipping stop words and numbers", async () => {
    const o = await out("The cache is warm. Cache hits beat cache misses in 2026, 2026, 2026.");
    expect(o.topWords[0]).toEqual({ word: "cache", count: 3 });
    expect(o.topWords.some((w) => w.word === "the" || w.word === "2026")).toBe(false);
  });
});
