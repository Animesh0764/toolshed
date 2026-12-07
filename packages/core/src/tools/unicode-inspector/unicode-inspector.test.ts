import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

const cp = (n: number) => String.fromCodePoint(n);
type Out = {
  characters: { codePoint: string; note: string; script: string }[];
  counts: Record<string, number>;
  cleaned: string;
  warnings: string[];
};
const run = (text: string) => runTool(tool, { text }, createFixedContext());
const out = async (text: string) => {
  const r = await run(text);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("unicode-inspector", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("counts agree with the platform", async () => {
    const t = `héllo ${cp(0x1f600)} e${cp(0x301)}`;
    const o = await out(t);
    expect(o.counts).toMatchObject({ codePoints: [...t].length, utf16Units: t.length, utf8Bytes: Buffer.byteLength(t) });
  });

  it("finds bidi controls (Trojan Source) and BOMs", async () => {
    const o = await out(`if (isAdmin${cp(0x202e)}) {} ${cp(0xfeff)}`);
    expect(o.warnings.join()).toMatch(/Trojan Source/);
    expect(o.characters.some((c) => c.note.startsWith("byte order mark"))).toBe(true);
    expect(o.cleaned).not.toMatch(/[‮﻿]/);
  });

  it("NFD text is flagged and cleaned to NFC", async () => {
    const o = await out(`cafe${cp(0x301)}`);
    expect(o.warnings.join()).toMatch(/NFC/);
    expect(o.cleaned).toBe(`caf${cp(0xe9)}`);
  });

  it("plain ASCII has no warnings", async () => {
    expect((await out("hello world")).warnings).toEqual([]);
  });

  it("genuine Cyrillic words aren't flagged as mixed", async () => {
    const privet = [0x043f, 0x0440, 0x0438, 0x0432, 0x0435, 0x0442].map(cp).join("");
    expect((await out(privet)).warnings.join()).not.toMatch(/mixes/);
  });
});
