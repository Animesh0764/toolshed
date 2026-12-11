#!/usr/bin/env node
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CATEGORY_IDS, type CategoryId } from "@toolshed/core";
import { isolatedWorkerMain, runIsolated } from "@toolshed/core/node";
import { createServer, VERSION } from "./server";

if (!isolatedWorkerMain()) await start();

async function start() {
  const HELP = `toolshed-mcp ${VERSION} - Toolshed tools over MCP (stdio)

  --expose a,b        register these tools directly (in addition to the meta tools)
  --category c[,d]    register every tool in these categories directly
  --all               register every tool directly (uses a lot of context)
  --no-meta           don't register search_tools/describe_tool/run_tool
  --allow-network     let tools fetch URLs you give them (off by default)
  --log-level info    log tool names (never arguments) to stderr
  --out-dir <path>    where tools that produce files (PDF tools) write them (default: a temp folder)

Claude Code:  claude mcp add toolshed -- npx -y toolshed-mcp`;

  const { values } = parseArgs({
    options: {
      expose: { type: "string" },
      category: { type: "string" },
      all: { type: "boolean" },
      "no-meta": { type: "boolean" },
      "allow-network": { type: "boolean" },
      "log-level": { type: "string" },
      "out-dir": { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
    },
    strict: true,
  });

  if (values.help) {
    process.stderr.write(`${HELP}\n`);
    process.exit(0);
  }
  if (values.version) {
    process.stderr.write(`${VERSION}\n`);
    process.exit(0);
  }

  const split = (s?: string) =>
    s
      ? s
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
      : undefined;
  const categories = split(values.category);
  for (const c of categories ?? []) {
    if (!CATEGORY_IDS.includes(c as CategoryId)) {
      process.stderr.write(`Unknown category "${c}". Categories: ${CATEGORY_IDS.join(", ")}\n`);
      process.exit(2);
    }
  }
  const log = values["log-level"] ? (m: string) => process.stderr.write(`[toolshed-mcp] ${m}\n`) : undefined;
  const server = await createServer({
    ...(values["out-dir"] ? { outDir: values["out-dir"] } : {}),
    expose: split(values.expose),
    categories: categories as CategoryId[] | undefined,
    all: values.all,
    meta: !values["no-meta"],
    allowNetwork: values["allow-network"],
    log: (m) => (m.startsWith("warning") ? process.stderr.write(`[toolshed-mcp] ${m}\n`) : log?.(m)),
    runIsolated: (id, input) => runIsolated(new URL(import.meta.url), id, input),
  });
  await server.connect(new StdioServerTransport());
}
