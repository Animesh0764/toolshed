/**
 * pnpm verify:tool <slug>: the Definition of Done for one tool (PRD §9, TRD §12).
 * Every step must pass. Never skip a step or loosen a check to get green.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { ROOT, toolSlugs } from "./lib";

const slug = process.argv[2];
if (!slug) {
  console.error("usage: pnpm verify:tool <slug>");
  process.exit(2);
}
if (!toolSlugs().includes(slug)) {
  console.error(
    `No tool "${slug}" in packages/core/src/tools. Scaffold it with: pnpm new:tool ${slug} --category <c> --runtime pure`,
  );
  process.exit(2);
}

const env = { ...process.env, TOOL_ID: slug, FORCE_COLOR: "1" };
const results: { step: string; ok: boolean; ms: number; note?: string }[] = [];

function sh(step: string, cmd: string, args: string[], cwd = ROOT): boolean {
  process.stdout.write(`\n\x1b[1m▸ ${step}\x1b[0m\n`);
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd, env, stdio: "inherit" });
  const ok = r.status === 0;
  results.push({ step, ok, ms: Date.now() - t0 });
  return ok;
}

function check(step: string, fn: () => string | undefined) {
  process.stdout.write(`\n\x1b[1m▸ ${step}\x1b[0m\n`);
  const t0 = Date.now();
  const err = fn();
  if (err) console.error(err);
  results.push({ step, ok: !err, ms: Date.now() - t0, note: err });
}

/** gz size of the tool's lazy chunk plus everything it pulls in, minus the shared page runtime. */
function toolChunkBytes(): { bytes: number; files: string[]; initialBytes: number } | string {
  const dir = join(ROOT, "apps/web/dist/_astro");
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  const entry = files.find((f) => f.startsWith(`${slug}.`));
  if (!entry) return `no chunk named ${slug}.*.js in dist/_astro`;
  const html = readFileSync(join(ROOT, `apps/web/dist/tools/${slug}/index.html`), "utf8");
  // Shared runtime = everything the page loads before the tool runs.
  const shared = new Set<string>();
  const walk = (f: string, into: Set<string>, dynamic: boolean) => {
    if (into.has(f) || !existsSync(join(dir, f))) return;
    into.add(f);
    const src = readFileSync(join(dir, f), "utf8");
    // Static imports use "…"; Vite writes dynamic ones as import(`./x.js`) and lists their deps in __vite__mapDeps.
    for (const m of src.matchAll(/(?:from|import)\s*["'`]\.\/([^"'`]+\.js)["'`]/g)) walk(m[1] as string, into, dynamic);
    if (dynamic) {
      for (const m of src.matchAll(/import\(\s*["'`]\.\/([^"'`]+\.js)["'`]\s*\)/g)) walk(m[1] as string, into, dynamic);
      for (const m of src.matchAll(/["'`]_astro\/([^"'`]+\.js)["'`]/g)) walk(m[1] as string, into, dynamic);
    }
  };
  for (const m of html.matchAll(/\/_astro\/([^"'\s]+\.js)/g)) walk(m[1] as string, shared, false);
  const tool = new Set<string>();
  walk(entry, tool, true);
  const own = [...tool].filter((f) => !shared.has(f));
  const gz = (fs: Iterable<string>) => [...fs].reduce((n, f) => n + gzipSync(readFileSync(join(dir, f))).length, 0);
  return { bytes: gz(own), files: own, initialBytes: gz(shared) };
}

const toolDir = join(ROOT, "packages/core/src/tools", slug);
const isHeavy = /heavy:\s*true/.test(readFileSync(join(toolDir, "index.ts"), "utf8"));

const steps: (() => unknown)[] = [
  () => sh("registry: generate", "pnpm", ["-s", "gen:registry"]),
  () => sh("registry: validate", "pnpm", ["-s", "validate:registry", slug]),
  () => sh("types: core", "pnpm", ["exec", "tsc", "-p", "packages/core/tsconfig.json"]),
  () =>
    sh("lint: biome (tool folder)", "pnpm", [
      "exec",
      "biome",
      "check",
      "--diagnostic-level=warn",
      "--error-on-warnings",
      `packages/core/src/tools/${slug}`,
    ]),
  () =>
    sh("unit + golden + vectors", "pnpm", [
      "exec",
      "vitest",
      "run",
      `packages/core/src/tools/${slug}`,
      "packages/core/src/examples.test.ts",
    ]),
  () => sh("cli + mcp", "pnpm", ["exec", "vitest", "run", "packages/cli", "packages/mcp"]),
  () => sh("web: build + headers", "pnpm", ["--filter", "@toolshed/web", "build"]),
  () =>
    check("budget: tool chunk ≤ 150 KB gz (else heavy: true)", () => {
      const r = toolChunkBytes();
      if (typeof r === "string") return r;
      const kb = r.bytes / 1024;
      console.log(`  ${kb.toFixed(1)} KB gz across ${r.files.length} chunk(s): ${r.files.join(", ")}`);
      return kb > 150 && !isHeavy
        ? `tool chunk is ${kb.toFixed(1)} KB gz: mark the tool heavy: true (Worker) or slim its deps`
        : undefined;
    }),
  () =>
    check("budget: page initial JS ≤ 90 KB gz", () => {
      const r = toolChunkBytes();
      if (typeof r === "string") return r;
      const kb = r.initialBytes / 1024;
      console.log(`  ${kb.toFixed(1)} KB gz loaded before the tool runs`);
      return kb > 90 ? `initial JS is ${kb.toFixed(1)} KB gz (budget 90): move code behind a dynamic import` : undefined;
    }),
  () => sh("e2e: page, examples, 0 requests, SEO, privacy", "pnpm", ["exec", "playwright", "test"]),
];

for (const step of steps) {
  const before = results.length;
  step();
  if (results.slice(before).some((r) => !r.ok)) break; // later steps depend on earlier ones
}

console.log("\n\x1b[1mverify:tool", slug, "\x1b[0m");
for (const r of results)
  console.log(`  ${r.ok ? "\x1b[32m✓\x1b[0m" : "\x1b[31m✗\x1b[0m"} ${r.step} \x1b[2m${(r.ms / 1000).toFixed(1)}s\x1b[0m`);
const failed = results.length < steps.length || results.some((r) => !r.ok);
console.log(
  failed
    ? "\n\x1b[31mNOT DONE: fix the failing step, don't skip it.\x1b[0m"
    : "\n\x1b[32mDONE: tick it in docs/BACKLOG.md and add a changelog line.\x1b[0m",
);
process.exit(failed ? 1 : 0);
