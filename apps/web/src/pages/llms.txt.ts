import type { APIRoute } from "astro";
import { CATEGORIES, meta } from "../lib/data";
import { INTENT_GROUPS } from "../lib/intent-pages";

export const GET: APIRoute = ({ site }) => {
  const base = site?.href.replace(/\/$/, "") ?? "";
  const lines = [
    "# Toolshed",
    "",
    "> Deterministic developer tools (JWT, cron, JSON, webhooks, encodings…) that run locally in the browser, as a CLI (`npx toolshed-cli`) and as an MCP server (`npx -y toolshed-mcp`).",
    "",
    "Each link below is a Markdown page for one tool: what it does, its input fields and CLI flags, output fields, examples, FAQ and references. The same page as HTML is at the URL without `.md` plus a trailing slash.",
    "",
    "Run any tool with `npx toolshed-cli <id> --json`, or through the MCP server's `search_tools`, `describe_tool` and `run_tool`.",
    "",
  ];
  for (const c of CATEGORIES) {
    const tools = meta.filter((m) => m.category === c.id);
    if (!tools.length) continue;
    lines.push(`## ${c.name}`, "");
    for (const t of tools) lines.push(`- [${t.name}](${base}/tools/${t.id}.md): ${t.short} (id: \`${t.id}\`)`);
    lines.push("");
  }
  lines.push("## Quick converters", "", "Single-purpose pages built on the tools above, each preset for one job:", "");
  for (const g of INTENT_GROUPS) lines.push(`- ${g.group}: ${g.pages.map((p) => `[${p.name}](${base}/${p.slug}/)`).join(", ")}`);
  lines.push("");
  lines.push(
    "## Optional",
    "",
    `- [All tool schemas in one file](${base}/llms-full.txt): every tool's JSON input/output schema and an example input`,
    `- [MCP and CLI setup](${base}/agents/): connect Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Codex or Gemini CLI`,
    `- [Agent skill](${base}/skill.md): a SKILL.md that teaches coding agents to use the toolshed CLI`,
    `- [MCP server card](${base}/.well-known/mcp/server-card.json) and [API catalog](${base}/.well-known/api-catalog) (RFC 9727)`,
    `- [Cron expression reference](${base}/cron/): common cron schedules explained`,
    `- [HTTP status codes](${base}/http-status/): every status code with when to use it`,
    `- [Regex patterns](${base}/regex/): tested patterns for emails, UUIDs, IPs and more`,
    `- [MIME types](${base}/mime/): file extensions and their media types`,
    `- [chmod modes](${base}/chmod/): Unix permission modes explained`,
    "",
  );
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
