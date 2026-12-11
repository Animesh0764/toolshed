import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXED_NOW, fieldsOf } from "@toolshed/core";
import { meta } from "@toolshed/core/meta";
import { tools } from "@toolshed/core/registry";
import { describe, expect, it } from "vitest";
import { kebab } from "../src/args";
import { EXIT, type Io, main } from "../src/cli";

function makeIo(stdin = "", stdinIsTTY = true) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    readStdin: async () => stdin,
    stdinIsTTY,
    color: false,
    now: () => new Date(FIXED_NOW),
  };
  return { io, out, err };
}

/** Turn an example input object into argv (primary as positional, rest as flags). */
function toArgv(input: Record<string, unknown>, primary: string | undefined): string[] {
  const argv: string[] = [];
  for (const [k, v] of Object.entries(input)) {
    if (k === primary) continue;
    if (typeof v === "boolean") argv.push(v ? `--${kebab(k)}` : `--no-${kebab(k)}`);
    else if (Array.isArray(v)) for (const x of v) argv.push(`--${kebab(k)}`, String(x));
    else argv.push(`--${kebab(k)}`, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  // A list primary (files to merge) is several positionals.
  const pv = primary ? input[primary] : undefined;
  if (pv !== undefined) argv.unshift(...(Array.isArray(pv) ? pv.map(String) : [String(pv)]));
  return argv;
}

describe("cli: every example runs with --json and matches the golden output", () => {
  for (const m of meta.filter((x) => x.runtime !== "browser")) {
    describe(m.id, async () => {
      const tool = await (tools[m.id] as () => Promise<import("@toolshed/core").AnyTool>)();
      for (const ex of tool.examples) {
        it(ex.name, async () => {
          const { io, out, err } = makeIo();
          const code = await main([m.id, ...toArgv(ex.input as Record<string, unknown>, tool.primary), "--json"], io);
          expect(err.join("\n")).toBe("");
          const parsed = JSON.parse(out.join("\n"));
          if (typeof ex.expect === "function") expect((ex.expect as (o: unknown) => boolean)(parsed)).toBe(true);
          else if (ex.expect !== undefined) expect(parsed).toEqual(ex.expect);
          expect(code).toBe(parsed.valid === false ? EXIT.invalid : EXIT.ok);
        });
        it(`${ex.name} (pretty)`, async () => {
          const { io, out } = makeIo();
          await main([m.id, ...toArgv(ex.input as Record<string, unknown>, tool.primary)], io);
          expect(out.join("\n").length).toBeGreaterThan(0);
        });
      }
      it("has a flag for every input field", () => {
        const { io, out } = makeIo();
        return main(["describe", m.id], io).then(() => {
          for (const f of fieldsOf(tool.input)) expect(out.join("\n")).toContain(kebab(f.name));
        });
      });
    });
  }
});

describe("cli behaviour", () => {
  it("resolves aliases and reads stdin with -", async () => {
    const { io, out } = makeIo('{"b":1,"a":2}', false);
    expect(await main(["json", "-", "--sort-keys", "--minify", "--raw"], io)).toBe(EXIT.ok);
    expect(out).toEqual(['{"a":2,"b":1}']);
  });

  it("reads stdin implicitly when piped", async () => {
    const { io, out } = makeIo("[1]\n", false);
    await main(["json-formatter", "--raw", "--minify"], io);
    expect(out).toEqual(["[1]"]);
  });

  it("reads @file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "toolshed-"));
    writeFileSync(join(dir, "a.json"), '{"x":true}');
    const { io, out } = makeIo();
    await main(["json", `@${join(dir, "a.json")}`, "--minify", "--raw"], io);
    expect(out).toEqual(['{"x":true}']);
  });

  it("exits 1 on valid:false (bad JWT signature)", async () => {
    const t = meta.find((x) => x.id === "jwt-decoder")?.examples[0]?.input as { token: string };
    const { io } = makeIo();
    expect(await main(["jwt", t.token, "--key", "wrong-secret-wrong-secret-wrong-secret"], io)).toBe(EXIT.invalid);
  });

  it("exits 2 on usage errors and 3 on tool errors, without echoing secrets", async () => {
    let r = makeIo();
    expect(await main(["cron", "* * *", "--count", "abc"], r.io)).toBe(EXIT.usage);
    r = makeIo();
    expect(await main(["cron", "* * *", "--bogus"], r.io)).toBe(EXIT.usage);
    r = makeIo();
    expect(await main(["json", '{"password":"hunter2",}'], r.io)).toBe(EXIT.tool);
    expect(r.err.join("\n")).toContain("line 1, column 23");
    expect(r.err.join("\n")).not.toContain("hunter2");
    r = makeIo();
    expect(await main(["jwt", "a.b", "--key", "SUPERSECRET"], r.io)).toBe(EXIT.tool);
    expect(r.err.join("\n")).not.toContain("SUPERSECRET");
  });

  it("stdin: trims echo's newline, except for exact fields (signed webhook bodies)", async () => {
    const gh = ["--headers", "X-Hub-Signature-256: sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17"];
    const secret = ["--secret", "It's a Secret to Everybody"];
    const exact = makeIo("Hello, World!\n", false);
    expect(await main(["webhook", ...gh, ...secret], exact.io)).toBe(EXIT.invalid);
    const plain = makeIo("Hello, World!", false);
    expect(await main(["webhook", ...gh, ...secret], plain.io)).toBe(EXIT.ok);
    const json = makeIo('{"a":1}\n', false);
    expect(await main(["json", "--json"], json.io)).toBe(EXIT.ok);
  });

  it("validates enums with choices", async () => {
    const r = makeIo();
    expect(await main(["json", "{}", "--indent", "3"], r.io)).toBe(EXIT.usage);
    expect(r.err.join("\n")).toContain("2, 4, tab");
  });

  it("suggests tools for typos and lists/searches", async () => {
    let r = makeIo();
    expect(await main(["jwtt"], r.io)).toBe(EXIT.usage);
    expect(r.err.join("\n")).toContain("jwt-decoder");
    r = makeIo();
    await main(["list", "--json"], r.io);
    expect(JSON.parse(r.out.join("")).length).toBe(meta.length);
    r = makeIo();
    await main(["search", "crontab", "--json"], r.io);
    expect(
      JSON.parse(r.out.join(""))
        .slice(0, 2)
        .map((h: { id: string }) => h.id),
    ).toContain("cron-explainer");
  });
});
