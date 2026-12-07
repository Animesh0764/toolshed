/**
 * Runs every tool example through the *bundled* MCP server (dist/index.js) over stdio, as an agent would,
 * and compares the result with the same tool run from source. Source-level tests can't catch bundling
 * bugs: CJS/ESM interop once made cron and YAML tools fail, or silently degrade, only in the bundle.
 * Skips when dist hasn't been built (`pnpm --filter toolshed-mcp build`).
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { type AnyTool, createFixedContext, runTool } from "@toolshed/core";
import { meta } from "@toolshed/core/meta";
import { tools } from "@toolshed/core/registry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dist = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const ids = meta.filter((m) => m.runtime !== "network").map((m) => m.id);

describe.skipIf(!existsSync(dist))("bundled MCP server matches the source for every example", () => {
  const client = new Client({ name: "dist-smoke", version: "0" });
  beforeAll(async () => {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [dist] }));
  }, 30_000);
  afterAll(() => client.close());

  it.each(ids)(
    "%s",
    async (id) => {
      const tool = await (tools[id] as () => Promise<AnyTool>)();
      for (const ex of tool.examples) {
        const r = (await client.callTool({
          name: "run_tool",
          arguments: { id, input: ex.input as Record<string, unknown> },
        })) as { isError?: boolean; content: { text?: string }[]; structuredContent?: unknown };
        expect(r.isError ? r.content[0]?.text : "ok", ex.name).toBe("ok");
        const direct = await runTool(tool, ex.input);
        // Clock- or randomness-dependent output can't be compared exactly; everything else must match.
        const fixed = await runTool(tool, ex.input, createFixedContext());
        if (direct.ok && fixed.ok && JSON.stringify(direct.output) === JSON.stringify(fixed.output))
          expect(r.structuredContent, ex.name).toEqual(direct.output);
      }
    },
    60_000,
  );
});
