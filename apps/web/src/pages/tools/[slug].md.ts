import { categoryName } from "@toolshed/core";
import registry from "@toolshed/core/registry.json";
import type { APIRoute, GetStaticPaths } from "astro";
import { metaById } from "../../lib/data";

type Entry = (typeof registry)[number];
type Prop = { type?: string | string[]; description?: string; default?: unknown; enum?: unknown[]; items?: Prop };
type ObjSchema = { properties?: Record<string, Prop>; required?: string[] };

/** Markdown version of each tool page, for LLMs and agents (linked from /llms.txt). */
export const getStaticPaths: GetStaticPaths = () => registry.map((t) => ({ params: { slug: t.id }, props: { t } }));

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

function typeOf(p: Prop): string {
  if (p.enum) return p.enum.map((v) => `\`${String(v)}\``).join(" \\| ");
  const t = Array.isArray(p.type) ? p.type.join(" \\| ") : (p.type ?? "any");
  return t === "array" && p.items ? `${typeOf(p.items)}[]` : t;
}

function fieldTable(schema: ObjSchema, withFlags: boolean): string[] {
  const props = Object.entries(schema.properties ?? {});
  if (!props.length) return ["_No fields._"];
  const req = new Set(schema.required ?? []);
  const rows = withFlags
    ? ["| Field | CLI flag | Type | Required | Default | Description |", "|---|---|---|---|---|---|"]
    : ["| Field | Type | Description |", "|---|---|---|"];
  for (const [name, p] of props) {
    const desc = cell(p.description ?? "");
    if (withFlags) {
      const def = p.default === undefined || p.default === "" ? "" : `\`${JSON.stringify(p.default)}\``;
      rows.push(`| \`${name}\` | \`--${kebab(name)}\` | ${typeOf(p)} | ${req.has(name) ? "yes" : ""} | ${def} | ${desc} |`);
    } else {
      rows.push(`| \`${name}\` | ${typeOf(p)} | ${desc} |`);
    }
  }
  return rows;
}

export function toolMarkdown(t: Entry, base: string): string {
  const cli = t.aliases[0] ?? t.id;
  const out = [
    `# ${t.name}`,
    "",
    `> ${t.short}`,
    "",
    `- Web: ${base}/tools/${t.id}/`,
    `- Category: ${categoryName(metaById[t.id]?.category ?? "json-data")}`,
    `- CLI: \`npx toolshed-cli ${cli}${t.primary ? ` <${kebab(t.primary)}>` : ""} [flags]\` (add \`--json\` for machine-readable output)`,
    `- MCP: \`run_tool\` with \`{"id": "${t.id}", "input": {...}}\` via \`npx -y toolshed-mcp\``,
    `- Runs: ${t.runtime === "network" ? "in the browser, and makes network requests for this tool only" : "locally; nothing is sent to a server"}${t.sensitive ? ". Handles secrets: never logged or stored" : ""}`,
    "",
    t.seo.intro,
    "",
    "## Input",
    "",
    ...fieldTable(t.inputSchema as unknown as ObjSchema, true),
    "",
    "## Output",
    "",
    ...fieldTable(t.outputSchema as unknown as ObjSchema, false),
    "",
    "## Examples",
    "",
  ];
  for (const e of t.examples) {
    out.push(`### ${e.name}`, "", "```json", JSON.stringify(e.input, null, 2), "```", "");
  }
  // The page body is already Markdown with ## sections; only site-relative links need the origin.
  out.push(t.seo.body.trim().replace(/\]\(\//g, `](${base}/`), "");
  out.push("## FAQ", "");
  for (const f of t.seo.faq) out.push(`### ${f.q}`, "", f.a, "");
  if (t.references.length) {
    out.push("## References", "");
    for (const r of t.references) out.push(`- [${r.label}](${r.url})`);
    out.push("");
  }
  const related = t.related.map((id) => metaById[id]).filter((m) => !!m);
  if (related.length) {
    out.push("## Related tools", "");
    for (const r of related) out.push(`- [${r.name}](${base}/tools/${r.id}.md): ${r.short}`);
    out.push("");
  }
  return out.join("\n");
}

export const GET: APIRoute = ({ props, site }) => {
  const base = site?.href.replace(/\/$/, "") ?? "";
  return new Response(toolMarkdown(props.t as Entry, base), {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
};
