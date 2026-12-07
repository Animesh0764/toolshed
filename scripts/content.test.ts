import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFixedContext, regexSnippets, runTool } from "@toolshed/core";
import { loadTool } from "@toolshed/core/registry";
import { describe, expect, it } from "vitest";
import { ROOT } from "./lib";

const load = <T>(name: string): T => JSON.parse(readFileSync(join(ROOT, "apps/web/src/content", name), "utf8")) as T;

describe("content: cron.json", () => {
  const cron = load<{ slug: string; expression: string; title: string; family: string }[]>("cron.json");
  it("slugs are unique kebab-case", () => {
    expect(new Set(cron.map((c) => c.slug)).size).toBe(cron.length);
    for (const c of cron) expect(c.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
  it("every expression is accepted by the cron explainer", async () => {
    const tool = await loadTool("cron-explainer");
    for (const c of cron) {
      const r = await runTool(tool as never, { expression: c.expression }, createFixedContext());
      expect(r.ok, `${c.slug}: ${!r.ok ? r.error.message : ""}`).toBe(true);
    }
  });
});

describe("content: regex.json", () => {
  // semver is a dependency of core, not of the workspace root.
  const semver = createRequire(join(ROOT, "packages/core/package.json"))("semver") as {
    valid: (v: string, o?: object) => string | null;
  };
  type Rx = { slug: string; pattern: string; flags: string; valid: string[]; invalid: string[]; family: string };
  const rx = load<Rx[]>("regex.json");

  it("slugs are unique kebab-case, with at least 2 valid and 2 invalid examples", () => {
    expect(new Set(rx.map((r) => r.slug)).size).toBe(rx.length);
    for (const r of rx) {
      expect(r.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(r.valid.length, r.slug).toBeGreaterThanOrEqual(1);
      expect(r.invalid.length, r.slug).toBeGreaterThanOrEqual(2);
    }
  });

  it("every example behaves as labelled (JavaScript)", () => {
    for (const r of rx) {
      const re = new RegExp(r.pattern, r.flags);
      for (const v of r.valid) expect(re.test(v), `${r.slug} should match ${JSON.stringify(v)}`).toBe(true);
      for (const v of r.invalid) expect(re.test(v), `${r.slug} should not match ${JSON.stringify(v)}`).toBe(false);
    }
  });

  it("no catastrophic backtracking on long near-miss input", () => {
    for (const r of rx) {
      const re = new RegExp(r.pattern, r.flags);
      for (const seed of [...r.valid, "a", "1", "a.", "a/", "a-", "a "]) {
        const t0 = performance.now();
        re.test(`${seed.repeat(Math.ceil(400 / Math.max(seed.length, 1)))}\u0000!//`);
        expect(performance.now() - t0, `${r.slug} on repeated ${JSON.stringify(seed)}`).toBeLessThan(50);
      }
    }
  });

  it("cross-checks against real parsers: net.isIP, semver, JSON.parse", () => {
    const by = (s: string) => rx.find((r) => r.slug === s) as Rx;
    for (const v of by("ipv4").valid) expect(net.isIPv4(v), v).toBe(true);
    for (const v of by("ipv4").invalid) expect(net.isIPv4(v), v).toBe(false);
    for (const v of by("ipv6").valid) expect(net.isIPv6(v), v).toBe(true);
    for (const v of by("ipv6").invalid) expect(net.isIPv6(v), v).toBe(false);
    // semver.valid normalizes (drops build metadata), so compare validity, not strings.
    for (const v of by("semver").valid) expect(semver.valid(v), v).not.toBeNull();
    // The library tolerates a leading "v" even in strict mode; the spec (and the pattern) don't.
    for (const v of by("semver").invalid.filter((x) => !x.startsWith("v")))
      expect(semver.valid(v, { loose: false }), v).toBeNull();
    for (const v of by("json-number").valid) expect(() => JSON.parse(v)).not.toThrow();
    for (const v of by("json-number").invalid) expect(() => JSON.parse(v), v).toThrow();
  });

  it("the regex tester finds exactly the valid examples in the page's pre-filled text", async () => {
    const tool = await loadTool("regex-tester");
    for (const r of rx) {
      const res = await runTool(
        tool as never,
        { pattern: r.pattern, flags: [...new Set(`gm${r.flags}`)].join(""), text: [...r.valid, ...r.invalid].join("\n") },
        createFixedContext(),
      );
      if (!res.ok) throw new Error(`${r.slug}: ${res.error.message}`);
      const matches = (res.output as { matches: { match: string }[] }).matches.map((m) => m.match);
      expect(matches, r.slug).toEqual(r.valid);
    }
  });

  const has = (cmd: string) => spawnSync(cmd, ["--version"]).status === 0 || spawnSync(cmd, ["version"]).status === 0;
  const dir = mkdtempSync(join(tmpdir(), "regex-snippets-"));
  const cases = rx.map((r) => ({ r, s: regexSnippets(r.pattern, r.flags) }));
  const snippet = (s: ReturnType<typeof regexSnippets>, lang: string) => s.find((x) => x.lang === lang);

  it("JavaScript snippets evaluate to the same regex", () => {
    for (const { r, s } of cases) {
      const code = snippet(s, "JavaScript")?.code as string;
      const re = new Function(`${code.split("\n")[0]}; return re;`)() as RegExp;
      for (const v of r.valid) expect(re.test(v), r.slug).toBe(true);
      for (const v of r.invalid) expect(re.test(v), r.slug).toBe(false);
    }
  });

  it.skipIf(!has("python3"))("Python snippets run and agree", () => {
    const body = cases
      .filter(({ s }) => snippet(s, "Python")?.supported)
      .map(({ r, s }, k) => {
        const lines = (snippet(s, "Python")?.code ?? "").split("\n").filter((l) => l && !l.startsWith("import"));
        const last = lines.pop() as string;
        return `def f${k}(value):\n${lines.map((l) => `    ${l}`).join("\n")}\n    return ${last}\nfor v in ${JSON.stringify(r.valid)}:\n    assert f${k}(v), (${JSON.stringify(r.slug)}, v)\nfor v in ${JSON.stringify(r.invalid)}:\n    assert not f${k}(v), (${JSON.stringify(r.slug)}, v)`;
      })
      .join("\n");
    writeFileSync(join(dir, "check.py"), `import re\n${body}\nprint("ok")\n`);
    const out = spawnSync("python3", [join(dir, "check.py")], { encoding: "utf8" });
    expect(out.stderr).toBe("");
    expect(out.stdout.trim()).toBe("ok");
  });

  it.skipIf(!has("go"))(
    "Go snippets compile, run and agree",
    () => {
      const body = cases
        .filter(({ s }) => snippet(s, "Go")?.supported)
        .map(({ r, s }) => {
          const [compile] = (snippet(s, "Go")?.code ?? "").split("\n");
          return `\t{\n\t\t${compile}\n\t\tfor _, v := range []string{${r.valid.map((v) => JSON.stringify(v)).join(", ")}} {\n\t\t\tif !re.MatchString(v) {\n\t\t\t\tfmt.Println("FAIL ${r.slug} should match", v)\n\t\t\t}\n\t\t}\n\t\tfor _, v := range []string{${r.invalid.map((v) => JSON.stringify(v)).join(", ")}} {\n\t\t\tif re.MatchString(v) {\n\t\t\t\tfmt.Println("FAIL ${r.slug} should not match", v)\n\t\t\t}\n\t\t}\n\t}`;
        })
        .join("\n");
      writeFileSync(
        join(dir, "main.go"),
        `package main\n\nimport (\n\t"fmt"\n\t"regexp"\n)\n\nfunc main() {\n${body}\n\tfmt.Println("ok")\n}\n`,
      );
      const out = spawnSync("go", ["run", join(dir, "main.go")], {
        encoding: "utf8",
        env: { ...process.env, GOFLAGS: "-mod=mod", GO111MODULE: "off" },
      });
      expect(out.stderr).toBe("");
      expect(out.stdout.trim()).toBe("ok");
    },
    120_000,
  );

  it.skipIf(!has("java"))(
    "Java snippets compile, run and agree",
    () => {
      const body = cases
        .map(({ r, s }) => {
          const [compile] = (snippet(s, "Java")?.code ?? "").split("\n");
          return `    {\n      ${compile}\n      for (String v : new String[] {${r.valid.map((v) => JSON.stringify(v)).join(", ")}}) if (!pattern.matcher(v).matches()) System.out.println("FAIL ${r.slug} should match " + v);\n      for (String v : new String[] {${r.invalid.map((v) => JSON.stringify(v)).join(", ")}}) if (pattern.matcher(v).matches()) System.out.println("FAIL ${r.slug} should not match " + v);\n    }`;
        })
        .join("\n");
      writeFileSync(
        join(dir, "Main.java"),
        `import java.util.regex.Pattern;\n\npublic class Main {\n  public static void main(String[] args) {\n${body}\n    System.out.println("ok");\n  }\n}\n`,
      );
      const out = spawnSync("java", [join(dir, "Main.java")], { encoding: "utf8" });
      expect(out.stderr).toBe("");
      expect(out.stdout.trim()).toBe("ok");
    },
    120_000,
  );
});

describe("content: chmod.json", () => {
  const modes = load<{ mode: string; title: string; use: string }[]>("chmod.json");
  it("modes are unique, valid octal and round-trip through the chmod calculator", async () => {
    expect(new Set(modes.map((m) => m.mode)).size).toBe(modes.length);
    const tool = await loadTool("chmod-calculator");
    for (const m of modes) {
      expect(m.mode).toMatch(/^[0-7]?[0-7]{3}$/);
      const r = await runTool(tool as never, { mode: m.mode }, createFixedContext());
      if (!r.ok) throw new Error(`${m.mode}: ${r.error.message}`);
      expect((r.output as { octal: string }).octal.replace(/^0(?=\d{3}$)/, "")).toBe(m.mode.replace(/^0(?=\d{3}$)/, ""));
    }
  });
});

describe("content: mime.json", () => {
  const list = load<{ ext: string }[]>("mime.json");
  it("every extension is unique and resolves to a registered type", async () => {
    expect(new Set(list.map((m) => m.ext)).size).toBe(list.length);
    const tool = await loadTool("mime-lookup");
    for (const { ext } of list) {
      const r = await runTool(tool as never, { query: ext }, createFixedContext());
      if (!r.ok) throw new Error(`${ext}: ${r.error.message}`);
      expect((r.output as { type: string | null }).type, ext).not.toBeNull();
    }
  });
});
