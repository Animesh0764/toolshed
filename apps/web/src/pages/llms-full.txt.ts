import registry from "@toolshed/core/registry.json";
import type { APIRoute } from "astro";

export const GET: APIRoute = ({ site }) => {
  const base = site?.href.replace(/\/$/, "") ?? "";
  const out = [
    "# Toolshed: full tool reference",
    "",
    "Run any tool with the MCP `run_tool` or `npx toolshed-cli <id> --json`.",
    "",
  ];
  for (const t of registry) {
    out.push(
      `## ${t.name} (\`${t.id}\`)`,
      "",
      t.short,
      "",
      `- URL: ${base}/tools/${t.id}/`,
      `- CLI: npx toolshed-cli ${t.aliases[0] ?? t.id}${t.primary ? ` <${t.primary}>` : ""}`,
      `- Runtime: ${t.runtime}${t.sensitive ? " (handles secrets)" : ""}`,
      "",
      "Input schema:",
      "```json",
      JSON.stringify(t.inputSchema, null, 2),
      "```",
      "",
      "Output schema:",
      "```json",
      JSON.stringify(t.outputSchema, null, 2),
      "```",
      "",
      "Example input:",
      "```json",
      JSON.stringify(t.examples[0]?.input ?? {}, null, 2),
      "```",
      "",
    );
  }
  return new Response(out.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
