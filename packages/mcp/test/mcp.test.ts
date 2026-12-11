import { existsSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { type AnyTool, createFixedContext, filesOf, producesFiles, runTool } from "@toolshed/core";
import { meta } from "@toolshed/core/meta";
import { tools } from "@toolshed/core/registry";
import { describe, expect, it } from "vitest";
import { createServer, type ServerOptions, snake } from "../src/server";

async function connect(opts: ServerOptions = {}) {
  const server = await createServer(opts);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe("mcp meta mode", () => {
  it("lists exactly the three meta tools", async () => {
    const c = await connect();
    const { tools: listed } = await c.listTools();
    expect(listed.map((t) => t.name)).toEqual(["search_tools", "describe_tool", "run_tool"]);
  });

  it("search_tools finds tools by intent", async () => {
    const c = await connect();
    for (const [query, id] of [
      ["decode jwt", "jwt-decoder"],
      ["crontab next run", "cron-explainer"],
      ["pretty print json", "json-formatter"],
    ]) {
      const r = await c.callTool({ name: "search_tools", arguments: { query } });
      expect((r.structuredContent as { tools: { id: string }[] }).tools[0]?.id, query).toBe(id);
    }
  });

  it("describe_tool returns JSON Schemas and examples", async () => {
    const c = await connect();
    const r = await c.callTool({ name: "describe_tool", arguments: { id: "cron-explainer" } });
    const d = r.structuredContent as {
      inputSchema: { properties: Record<string, unknown>; required?: string[] };
      examples: unknown[];
    };
    expect(Object.keys(d.inputSchema.properties)).toContain("expression");
    expect(d.inputSchema.required).toEqual(["expression"]);
    expect(d.examples.length).toBeGreaterThanOrEqual(2);
  });

  // One test per tool: a single test over every example ran close to the 5 s limit and timed out under load.
  it.each(meta.map((m) => m.id))("run_tool output matches the core run for every %s example (schema-valid)", async (id) => {
    const c = await connect();
    for (const m of meta.filter((x) => x.id === id)) {
      const tool = (await (tools[m.id] as () => Promise<AnyTool>)()) as AnyTool;
      for (const ex of tool.examples) {
        const r = await c.callTool({
          name: "run_tool",
          arguments: { id: m.id, input: ex.input as Record<string, unknown> },
        });
        expect(r.isError, `${m.id}: ${ex.name}`).toBeFalsy();
        const direct = await runTool(tool, ex.input);
        // Tools that read the clock or randomness give different output under the fixed test context; compare the rest exactly.
        const fixed = await runTool(tool, ex.input, createFixedContext());
        const deterministic = direct.ok && fixed.ok && JSON.stringify(direct.output) === JSON.stringify(fixed.output);
        if (producesFiles(tool.output)) {
          // Over MCP, produced files are written to disk: same names and sizes, a path instead of base64.
          const sc = r.structuredContent as { files: { name: string; bytes: number; path: string }[] };
          const want = direct.ok ? filesOf(direct.output) : [];
          expect(sc.files.map((f) => f.name)).toEqual(want.map((f) => f.name));
          for (const f of sc.files) expect(existsSync(f.path), f.path).toBe(true);
          const rest = (o: unknown) => ({ ...(o as object), files: undefined });
          if (deterministic) expect(rest(r.structuredContent)).toEqual(rest(direct.output));
          continue;
        }
        expect(tool.output.safeParse(r.structuredContent).success).toBe(true);
        if (deterministic) expect(r.structuredContent).toEqual(direct.output);
      }
    }
  });

  it("returns isError with a hint for bad input, without echoing secrets", async () => {
    const c = await connect();
    let r = await c.callTool({
      name: "run_tool",
      arguments: { id: "json-formatter", input: { text: '{"pw":"hunter2",}' } },
    });
    expect(r.isError).toBe(true);
    const text = (r.content as { text: string }[])[0]?.text ?? "";
    expect(text).toMatch(/line 1, column 17/);
    expect(text).toMatch(/Hint:/);
    expect(text).not.toContain("hunter2");
    r = await c.callTool({ name: "run_tool", arguments: { id: "cron-explainer", input: { count: 3 } } });
    expect(r.isError).toBe(true);
    expect((r.content as { text: string }[])[0]?.text).toMatch(/invalid_input: expression/);
    r = await c.callTool({ name: "run_tool", arguments: { id: "nope", input: {} } });
    expect(r.isError).toBe(true);
  });
});

describe("mcp direct mode", () => {
  it("registers exposed tools with snake_case names, schemas and annotations", async () => {
    const c = await connect({ expose: ["jwt-decoder"], meta: false });
    const { tools: listed } = await c.listTools();
    expect(listed.map((t) => t.name)).toEqual(["jwt_decoder"]);
    expect(listed[0]?.inputSchema.properties).toHaveProperty("token");
    expect(listed[0]?.outputSchema).toBeTruthy();
    expect(listed[0]?.description).toMatch(/instead of guessing/);
  });

  it("runs a direct tool and validates structuredContent against outputSchema", async () => {
    const c = await connect({ categories: ["backend"] });
    const { tools: listed } = await c.listTools();
    expect(listed.map((t) => t.name)).toContain(snake("cron-explainer"));
    const r = await c.callTool({ name: "cron_explainer", arguments: { expression: "@hourly", count: 2 } });
    expect(r.isError).toBeFalsy();
    expect((r.structuredContent as { expression: string }).expression).toBe("0 * * * *");
  });
});
