import { existsSync } from "node:fs";
import { join } from "node:path";
import { type AnyTool, CATEGORY_IDS, fieldsOf } from "../packages/core/src/index";
import { backlogSlugs, loadAllTools, TOOLS_DIR, toolSlugs } from "./lib";

/** Global CLI flags; an input field with one of these names would be unreachable from the CLI. */
const RESERVED_FIELDS = ["json", "raw", "help", "version", "outDir"];
/** Keys of FieldMeta in packages/core/src/fields.ts; any other .meta() key is silently ignored by the UI and CLI. */
const META_KEYS = ["widget", "accept", "lang", "secret", "exact", "label", "placeholder", "showWhen", "description"];
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
/** Words as rendered on the page: Markdown syntax (table pipes and rules, heading marks, emphasis, backticks, link URLs) removed. */
const renderedWords = (md: string) =>
  words(
    md
      .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, " ") // table separator rows
      .replace(/\]\([^)]*\)/g, "]") // link targets
      .replace(/[|#*`>[\]]/g, " ")
      .replace(/(^|\s)[-–](?=\s)/g, " "),
  );

export interface Problem {
  id: string;
  level: "error" | "warn";
  msg: string;
}

export async function validateRegistry(onlyId?: string): Promise<Problem[]> {
  const problems: Problem[] = [];
  const slugs = toolSlugs();
  const tools = await loadAllTools();
  const ids = new Set(tools.map((t) => t.id));
  const planned = await backlogSlugs();
  const aliasOwner = new Map<string, string>();

  const check = (t: AnyTool, cond: boolean, msg: string, level: Problem["level"] = "error") => {
    if (!cond) problems.push({ id: t.id, level, msg });
  };

  tools.forEach((t, i) => {
    const slug = slugs[i] as string;
    check(t, t.id === slug, `id "${t.id}" must match folder name "${slug}"`);
    check(t, KEBAB.test(t.id), "id must be kebab-case");
    check(t, CATEGORY_IDS.includes(t.category), `unknown category "${t.category}"`);
    const placeholder = JSON.stringify([t.name, t.short, t.keywords, t.seo, t.examples.map((e) => e.name), t.references ?? []]);
    check(t, !/\bTODO\b/.test(placeholder), "scaffold TODOs left in name/short/keywords/seo/examples/references");
    check(t, t.short.length <= 90, `short is ${t.short.length} chars (max 90)`);
    check(t, t.keywords.length >= 5, `keywords: ${t.keywords.length} (min 5)`);
    check(t, t.examples.length >= 2, `examples: ${t.examples.length} (min 2)`);
    check(t, t.examples.filter((e) => e.expect !== undefined).length >= 2, "at least 2 examples need an `expect`");
    check(t, t.related.length >= 3, `related: ${t.related.length} (min 3)`);
    for (const r of t.related) {
      check(t, r !== t.id, "related must not include itself");
      check(t, ids.has(r) || planned.has(r), `related "${r}" is neither a tool nor in BACKLOG.md`);
    }
    check(t, t.seo.title.length <= 60, `seo.title is ${t.seo.title.length} chars (max 60)`);
    const dl = t.seo.description.length;
    check(t, dl >= 120 && dl <= 160, `seo.description is ${dl} chars (120–160)`);
    const bw = renderedWords(t.seo.body);
    check(t, bw >= 300, `seo.body is ${bw} words (min 300)`);
    check(t, t.seo.faq.length >= 3, `seo.faq: ${t.seo.faq.length} (min 3)`);
    check(t, words(t.seo.intro) > 0, "seo.intro is empty");
    check(t, /^\d{4}-\d{2}-\d{2}$/.test(t.since), "since must be YYYY-MM-DD");
    if (t.category === "security") {
      check(t, (t.references?.length ?? 0) > 0, "security tools need `references`");
      check(t, existsSync(join(TOOLS_DIR, t.id, "vectors.ts")), "security tools need vectors.ts");
    }
    let fields: ReturnType<typeof fieldsOf> = [];
    try {
      fields = fieldsOf(t.input);
    } catch (e) {
      check(t, false, (e as Error).message);
    }
    if (t.primary)
      check(
        t,
        fields.some((f) => f.name === t.primary),
        `primary "${t.primary}" is not an input field`,
      );
    for (const f of fields) {
      check(t, !!f.description, `input field "${f.name}" has no .describe() text`);
      check(
        t,
        !RESERVED_FIELDS.includes(f.name),
        `input field "${f.name}" collides with a CLI flag (${RESERVED_FIELDS.join(", ")})`,
      );
      for (const k of Object.keys(f.meta))
        check(t, META_KEYS.includes(k), `input field "${f.name}" has unknown meta key "${k}" (allowed: ${META_KEYS.join(", ")})`);
      const sw = f.meta.showWhen;
      if (sw)
        for (const k of Object.keys(sw))
          check(
            t,
            fields.some((x) => x.name === k),
            `input field "${f.name}" showWhen refers to unknown field "${k}"`,
          );
    }
    for (const a of t.aliases ?? []) {
      const owner = aliasOwner.get(a);
      check(t, !owner, `alias "${a}" already used by ${owner}`);
      check(t, !ids.has(a) || a === t.id, `alias "${a}" collides with a tool id`);
      aliasOwner.set(a, t.id);
    }
  });

  const browser = tools.filter((t) => t.runtime === "browser").length;
  if (tools.length && browser / tools.length > 0.1) {
    problems.push({
      id: "*",
      level: "warn",
      msg: `${browser}/${tools.length} tools are browser-only (>10%)`,
    });
  }
  return onlyId ? problems.filter((p) => p.id === onlyId || p.id === "*") : problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = await validateRegistry(process.argv[2]);
  for (const p of problems) console.log(`${p.level === "error" ? "✗" : "!"} ${p.id}: ${p.msg}`);
  const errors = problems.filter((p) => p.level === "error").length;
  console.log(errors ? `${errors} error(s)` : "registry valid");
  process.exit(errors ? 1 : 0);
}
