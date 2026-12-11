import server from "../../../../packages/mcp/server.json" with { type: "json" };
import { CATEGORIES, meta } from "./data";

/** Tools agents can call (browser-only tools are web-only). */
const agentTools = () => meta.filter((m) => m.runtime !== "browser");

/**
 * MCP server card. MCP has no ratified discovery document yet; this follows the draft "server card"
 * proposal (SEP-1649) by extending the MCP Registry's server.json with the tools a client will see.
 */
export function serverCard(base: string) {
  return {
    ...server,
    documentationUrl: `${base}/agents/`,
    iconUrl: `${base}/favicon.svg`,
    tools: [
      { name: "search_tools", description: "Find a deterministic developer tool by keyword." },
      { name: "describe_tool", description: "Get a tool's input and output JSON Schema plus example inputs." },
      { name: "run_tool", description: "Run a tool with an input object matching its schema." },
    ],
    toolCatalog: agentTools().map((t) => ({ id: t.id, name: t.name, description: t.short, category: t.category })),
  };
}

/** RFC 9727 API catalog: a linkset pointing at the MCP server, the CLI and their docs. */
export function apiCatalog(base: string) {
  return {
    linkset: [
      {
        anchor: `${base}/.well-known/api-catalog`,
        item: [{ href: `${base}/agents/`, title: "Toolshed MCP server and CLI" }],
      },
      {
        anchor: `${base}/agents/`,
        "service-desc": [
          { href: `${base}/.well-known/mcp/server-card.json`, type: "application/json", title: "MCP server card" },
          { href: `${base}/llms-full.txt`, type: "text/plain", title: "Every tool's JSON Schema" },
        ],
        "service-doc": [
          { href: `${base}/agents/`, type: "text/html", title: "Setup for Claude Code, Cursor, VS Code, Codex and more" },
          { href: `${base}/llms.txt`, type: "text/plain" },
          { href: `${base}/skill.md`, type: "text/markdown", title: "Agent skill for the toolshed CLI" },
        ],
      },
    ],
  };
}

/** An Agent Skill (SKILL.md) that teaches coding agents when and how to use the toolshed CLI. */
export function skillMarkdown(base: string): string {
  const byCat = CATEGORIES.map((c) => ({ c, tools: agentTools().filter((t) => t.category === c.id) })).filter(
    (x) => x.tools.length,
  );
  return [
    "---",
    "name: toolshed",
    `description: Run deterministic developer tools locally with the toolshed CLI instead of computing by hand - decode and verify JWTs, explain cron schedules, verify webhook signatures, hash, encode, format JSON/YAML/SQL, parse certificates, convert units, and merge, split or watermark PDFs. Use when a task needs an exact answer about a token, schedule, signature, encoding, format or file.`,
    "---",
    "",
    "# Toolshed CLI",
    "",
    `Toolshed has ${agentTools().length} tools that run locally with no network access (unless a tool fetches a URL you give it) and give exact, tested results. Prefer them over guessing or writing one-off scripts for encodings, signatures, schedules and conversions.`,
    "",
    "## Run",
    "",
    "```sh",
    "npx -y toolshed-cli search <words>          # find a tool id",
    "npx -y toolshed-cli describe <id>           # flags and an example input",
    "npx -y toolshed-cli <id> <input> --json     # run it; exact JSON output",
    "```",
    "",
    "- Main input is positional: text, `-` for stdin, or `@path` to read a file. Other fields are `--kebab-case` flags.",
    "- `--json` prints the exact output object; `--raw` prints only the main text.",
    "- Exit codes: 0 ok, 1 a validation answer of `valid: false` (e.g. a bad signature), 2 bad input, 3 tool error, 4 network error.",
    '- File tools (PDF) take file paths and write results to the current directory, or `--out-dir`; they never overwrite, adding " (1)" instead.',
    '- Never paste production secrets into commands that end up in shell history; pass them through environment variables, e.g. `--key "$JWT_SECRET"`.',
    "",
    "## Examples",
    "",
    "```sh",
    'npx -y toolshed-cli jwt-decoder "$TOKEN" --key "$JWT_SECRET" --json',
    'npx -y toolshed-cli cron-explainer "*/15 9-18 * * 1-5" --json',
    "cat payload.json | npx -y toolshed-cli json-formatter - --sort-keys --raw",
    "npx -y toolshed-cli pdf-merge a.pdf b.pdf --output-name combined",
    "```",
    "",
    "## Tools by category",
    "",
    ...byCat.flatMap(({ c, tools }) => [`### ${c.name}`, "", ...tools.map((t) => `- \`${t.id}\`: ${t.short}`), ""]),
    "## More",
    "",
    `- Per-tool docs in Markdown: \`${base}/tools/<id>.md\``,
    `- MCP server instead of the CLI: \`npx -y toolshed-mcp\` (setup: ${base}/agents/)`,
    "",
  ].join("\n");
}
