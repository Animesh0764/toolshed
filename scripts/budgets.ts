/** Bundle-size budgets (TRD §11), shared by `verify:tool` (one tool) and `check-budgets` (all tools, CI). */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { ROOT } from "./lib";

export const TOOL_CHUNK_KB = 150;
export const INITIAL_JS_KB = 90;

/** gz size of the tool's lazy chunk plus everything it pulls in, minus the shared page runtime. */
export function toolChunkBytes(slug: string): { bytes: number; files: string[]; initialBytes: number } | string {
  const dir = join(ROOT, "apps/web/dist/_astro");
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  const entry = files.find((f) => f.startsWith(`${slug}.`));
  if (!entry) return `no chunk named ${slug}.*.js in dist/_astro`;
  const html = readFileSync(join(ROOT, `apps/web/dist/tools/${slug}/index.html`), "utf8");
  // Shared runtime = everything the page loads before the tool runs.
  const shared = new Set<string>();
  const walk = (f: string, into: Set<string>, dynamic: boolean, stop?: Set<string>) => {
    // Code the page already loaded isn't the tool's; don't follow its lazy imports (other tools) either.
    if (into.has(f) || stop?.has(f) || !existsSync(join(dir, f))) return;
    into.add(f);
    const src = readFileSync(join(dir, f), "utf8");
    // Static imports use "…"; Vite writes dynamic ones as import(`./x.js`) and lists their deps in __vite__mapDeps.
    for (const m of src.matchAll(/(?:from|import)\s*["'`]\.\/([^"'`]+\.js)["'`]/g)) walk(m[1] as string, into, dynamic, stop);
    if (dynamic) {
      for (const m of src.matchAll(/import\(\s*["'`]\.\/([^"'`]+\.js)["'`]\s*\)/g)) walk(m[1] as string, into, dynamic, stop);
      for (const m of src.matchAll(/["'`]_astro\/([^"'`]+\.js)["'`]/g)) walk(m[1] as string, into, dynamic, stop);
    }
  };
  for (const m of html.matchAll(/\/_astro\/([^"'\s]+\.js)/g)) walk(m[1] as string, shared, false);
  const tool = new Set<string>();
  walk(entry, tool, true, shared);
  const own = [...tool].filter((f) => !shared.has(f));
  const gz = (fs: Iterable<string>) => [...fs].reduce((n, f) => n + gzipSync(readFileSync(join(dir, f))).length, 0);
  return { bytes: gz(own), files: own, initialBytes: gz(shared) };
}
