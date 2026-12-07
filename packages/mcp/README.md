# toolshed-mcp

An MCP server that gives coding agents deterministic answers instead of guesses: decode and verify JWTs, explain cron schedules, format and diff JSON, verify webhook signatures, convert YAML, compute CIDR ranges and more.

```sh
# Claude Code
claude mcp add toolshed -- npx -y toolshed-mcp
```

Cursor and other clients:

```json
{ "mcpServers": { "toolshed": { "command": "npx", "args": ["-y", "toolshed-mcp"] } } }
```

It exposes three tools: `search_tools` (find a tool by intent), `describe_tool` (input schema and examples) and `run_tool`. Tools run locally; inputs that may hold secrets are never echoed in errors.

Requires Node.js 20 or later. MIT licensed. The same tools are available as a CLI: [`toolshed-cli`](https://www.npmjs.com/package/toolshed-cli).
