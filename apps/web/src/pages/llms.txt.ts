import type { APIRoute } from "astro";
import { CATEGORIES, meta } from "../lib/data";

export const GET: APIRoute = ({ site }) => {
  const base = site?.href.replace(/\/$/, "") ?? "";
  const lines = [
    "# Toolshed",
    "",
    "> Deterministic developer tools (JWT, cron, JSON, webhooks, encodings…) that run locally in the browser, as a CLI (`npx toolshed-cli`) and as an MCP server (`npx -y toolshed-mcp`).",
    "",
    `Full input/output schemas: ${base}/llms-full.txt`,
    "",
  ];
  for (const c of CATEGORIES) {
    const tools = meta.filter((m) => m.category === c.id);
    if (!tools.length) continue;
    lines.push(`## ${c.name}`, "");
    for (const t of tools) lines.push(`- [${t.name}](${base}/tools/${t.id}/): ${t.short} (id: \`${t.id}\`)`);
    lines.push("");
  }
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
