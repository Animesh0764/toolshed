import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  identical: boolean;
  unified: string;
  inline?: string;
  stats: { added: number; removed: number };
  warnings: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

const hasPatch = spawnSync("patch", ["--version"]).status === 0;
const U = (cp: number) => String.fromCodePoint(cp);

describe("text-diff", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ left: "", right: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it.skipIf(!hasPatch)(
    "the unified diff applies cleanly with patch(1) and reproduces the right side",
    { timeout: 60_000 },
    async () => {
      const line = fc.stringMatching(/^[a-z ]{0,6}$/);
      await fc.assert(
        fc.asyncProperty(fc.array(line, { maxLength: 12 }), fc.array(line, { maxLength: 12 }), async (a, b) => {
          const left = a.map((l) => `${l}\n`).join("");
          const right = b.map((l) => `${l}\n`).join("");
          fc.pre(left !== "" || right !== "");
          const o = await out({ left, right });
          if (o.identical) return left === right;
          const dir = mkdtempSync(join(tmpdir(), "textdiff-"));
          writeFileSync(join(dir, "f"), left);
          writeFileSync(join(dir, "p.diff"), `${o.unified.replace(/^--- a$/m, "--- f").replace(/^\+\+\+ b$/m, "+++ f")}\n`);
          const r = spawnSync("patch", ["-s", "-p0", "-i", "p.diff"], { cwd: dir, encoding: "utf8" });
          if (r.status !== 0) throw new Error(`${r.stdout}${r.stderr}\n${o.unified}`);
          return readFileSync(join(dir, "f"), "utf8") === right;
        }),
        { numRuns: 60 },
      );
    },
  );

  it("inline word diff reconstructs both sides", async () => {
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[a-z .]{0,30}$/), fc.stringMatching(/^[a-z .]{0,30}$/), async (a, b) => {
        fc.pre(a !== b && a.length > 0 && b.length > 0);
        const o = await out({ left: a, right: b, granularity: "words" });
        const inline = o.inline ?? "";
        const left = inline.replace(/\{\+[\s\S]*?\+\}/g, "").replace(/\[-([\s\S]*?)-\]/g, "$1");
        const right = inline.replace(/\[-[\s\S]*?-\]/g, "").replace(/\{\+([\s\S]*?)\+\}/g, "$1");
        return left === a && right === b;
      }),
      { numRuns: 200 },
    );
  });

  it("explains invisible differences", async () => {
    expect((await out({ left: "a b", right: `a${U(0xa0)}b` })).warnings.join()).toMatch(/non-breaking space/);
    expect((await out({ left: `caf${U(0xe9)}`, right: `cafe${U(0x301)}` })).warnings.join()).toMatch(/normalization/);
    expect((await out({ left: "x  \ny", right: "x\ny" })).warnings.join()).toMatch(/trailing whitespace/);
    expect((await out({ left: "ok", right: `o${U(0x200b)}k` })).warnings.join()).toMatch(/zero-width space/);
    expect((await out({ left: "if (a)", right: `if (a${U(0x202e)})` })).warnings.join()).toMatch(/bidirectional/);
  });

  it("ignore options", async () => {
    const o = await out({ left: "A  b\n", right: "a b\n", ignoreCase: true, ignoreWhitespace: true });
    expect(o.identical).toBe(true);
    expect(o.warnings[0]).toMatch(/Identical when ignoring case and whitespace/);
  });
});
