import { type AnyTool, CATEGORIES, type CategoryId, fieldsOf, runTool, type ToolMeta } from "@toolshed/core";
import { meta, metaById } from "@toolshed/core/meta";
import { loadTool } from "@toolshed/core/registry";
import type { WorkspaceTool } from "@toolshed/ui";
import { marked } from "marked";
import { INTENT_PAGES } from "./intent-pages";

export { CATEGORIES, meta, metaById };
export const SITE_NAME = "Toolshed";

export const toolsInCategory = (c: CategoryId) =>
  meta.filter((m) => m.category === c).sort((a, b) => a.name.localeCompare(b.name));
export const categoriesWithTools = () => CATEGORIES.filter((c) => toolsInCategory(c.id).length > 0);

/** Only shipped tools are linked; `related` may point at planned (BACKLOG) tools. */
export const shippedRelated = (m: ToolMeta) => m.related.map((id) => metaById[id]).filter((x): x is ToolMeta => !!x);

export function workspaceTool(m: ToolMeta): WorkspaceTool {
  return {
    id: m.id,
    name: m.name,
    aliases: m.aliases,
    primary: m.primary,
    sensitive: m.sensitive,
    heavy: m.heavy,
    runtime: m.runtime,
    examples: m.examples,
  };
}

/** Build-time data for a tool workspace. `input` pre-fills it (programmatic pages); otherwise the first example. */
export async function toolPageData(id: string, input?: Record<string, unknown>) {
  const tool = (await loadTool(id)) as AnyTool;
  const fields = fieldsOf(tool.input);
  // Run at build time so the page ships real output (no empty pane, no layout shift).
  const first = input ?? tool.examples[0]?.input;
  const initialResult = tool.runtime !== "browser" && first ? await runTool(tool, first) : undefined;
  return { tool, fields, initialResult };
}

/** "<base> | Toolshed" when it fits in 60 characters. */
export const pageTitle = (base: string) => (`${base} | ${SITE_NAME}`.length <= 60 ? `${base} | ${SITE_NAME}` : base);

export const md = (s: string) => marked.parse(s, { async: false }) as string;

/** Tools dated on or before the public launch were part of it; only later ones count as "new". */
export const LAUNCH_DATE = "2026-12-08";

export const newest = (n: number) =>
  [...meta].sort((a, b) => b.since.localeCompare(a.since) || a.name.localeCompare(b.name)).slice(0, n);

/** Hand-picked until analytics exist (TRD §5.7). */
export const MOST_USED = [
  "json-formatter",
  "jwt-decoder",
  "cron-explainer",
  "webhook-signature-verifier",
  "base64",
  "timestamp-converter",
  "uuid-generator",
  "regex-tester",
];

/** Quick-converter pages count as tools in what the site shows (each is a working, preset tool page). */
export const intentsInCategory = (c: CategoryId) => INTENT_PAGES.filter((p) => metaById[p.tool]?.category === c);
export const TOOL_COUNT = meta.length + INTENT_PAGES.length;
