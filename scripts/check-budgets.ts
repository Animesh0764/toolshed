/**
 * pnpm check:budgets — every tool page against the TRD §11 budgets, on an existing `apps/web/dist` build.
 * Initial JS ≤ 90 KB gz on every tool page; each tool's own chunk ≤ 150 KB gz unless the tool is `heavy`
 * (heavy tools run in the Worker and may be larger). CI runs this after the build.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { INITIAL_JS_KB, TOOL_CHUNK_KB, toolChunkBytes } from "./budgets";
import { ROOT, toolSlugs } from "./lib";

const failures: string[] = [];
let maxInitial = 0;
for (const slug of toolSlugs()) {
  const r = toolChunkBytes(slug);
  if (typeof r === "string") {
    failures.push(`${slug}: ${r}`);
    continue;
  }
  const heavy = /heavy:\s*true/.test(readFileSync(join(ROOT, "packages/core/src/tools", slug, "index.ts"), "utf8"));
  const own = r.bytes / 1024;
  const initial = r.initialBytes / 1024;
  maxInitial = Math.max(maxInitial, initial);
  if (initial > INITIAL_JS_KB) failures.push(`${slug}: initial JS ${initial.toFixed(1)} KB gz > ${INITIAL_JS_KB}`);
  if (own > TOOL_CHUNK_KB && !heavy)
    failures.push(`${slug}: tool chunk ${own.toFixed(1)} KB gz > ${TOOL_CHUNK_KB} (mark heavy: true or slim it)`);
}
console.log(
  `${toolSlugs().length} tool pages checked; largest initial JS ${maxInitial.toFixed(1)} KB gz (budget ${INITIAL_JS_KB}).`,
);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
