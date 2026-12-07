# Toolshed (working name)

Developer tools that run in your browser, your terminal and your AI agent. Each tool is defined once in `packages/core` and becomes a web page, a CLI command and an MCP tool.

Read `CLAUDE.md`, then `docs/PRD.md`, `docs/TRD.md` and `docs/BACKLOG.md`.

## Quick start

```sh
pnpm i
pnpm dev                      # registry + Astro dev server on http://localhost:4321
pnpm test                     # unit, golden, RFC vectors, CLI and MCP tests
pnpm build                    # registry → CLI/MCP bundles → static site + _headers
pnpm e2e                      # Playwright against the built site, with its real CSP
pnpm verify:tool jwt-decoder  # Definition of Done for one tool
```

Try the CLI and MCP server from source:

```sh
pnpm toolshed cron "*/15 9-18 * * 1-5" --timezones UTC --timezones Asia/Kolkata
echo '{"b":1,"a":2}' | pnpm toolshed json - --sort-keys --raw
claude mcp add toolshed-dev -- pnpm --dir "$PWD" mcp
```

## Layout

| Path | What |
|---|---|
| `packages/core` | `defineTool`, the tools, registry (generated), schema introspection, search |
| `packages/ui` | React components: `ToolWorkspace`, `AutoForm`, `OutputView`, `CommandPalette`, tokens |
| `packages/cli` | `toolshed` binary (flags derived from each tool's zod schema) |
| `packages/mcp` | `toolshed-mcp` stdio server (`search_tools` / `describe_tool` / `run_tool`, or `--expose`) |
| `apps/web` | Astro static site |
| `scripts` | `new-tool`, `gen-registry`, `validate-registry`, `gen-headers`, `serve-dist`, `verify-tool` |
| `e2e` | Playwright suites that iterate `registry.json` |

## Adding a tool

```sh
pnpm new:tool base64 --category encoding --runtime pure
# implement run → examples (with expect) → tests → (vectors for security) → seo → related
pnpm verify:tool base64
```
