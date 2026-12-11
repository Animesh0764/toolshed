import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, parse } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  type AnyTool,
  CATEGORY_IDS,
  type CategoryId,
  createToolSearch,
  fieldsOf,
  filesOf,
  producesFiles as producesFilesSchema,
  type RunResult,
  runTool,
} from "@toolshed/core";
import { meta, metaById } from "@toolshed/core/meta";
import { loadTool } from "@toolshed/core/registry";
import { z } from "zod";
import pkg from "../package.json" with { type: "json" };

export const VERSION = pkg.version;

export interface ServerOptions {
  /** Tool ids to register directly as first-class MCP tools. */
  expose?: string[];
  /** Register every tool in these categories directly. */
  categories?: CategoryId[];
  /** Register every tool directly. */
  all?: boolean;
  /** Keep the three meta tools when exposing directly (default: true). */
  meta?: boolean;
  allowNetwork?: boolean;
  log?: (msg: string) => void;
  /** Runs `heavy` tools in a worker thread with a timeout. Absent: run inline. */
  runIsolated?: (id: string, input: unknown) => Promise<RunResult>;
  /** Where produced files are written. Default: a new folder under the OS temp directory per call. */
  outDir?: string;
}

const fileFields = (tool: AnyTool) => fieldsOf(tool.input).filter((f) => f.meta.widget === "file");
const producesFiles = (tool: AnyTool) => producesFilesSchema(tool.output);

const FILE_NOTE =
  "File inputs take base64 content or an absolute path to a local file. Produced files are written to disk and their paths returned (no base64), so read or move them from there.";

/** Agents usually have paths, not base64: read absolute paths to existing files. */
async function resolveFileInputs(tool: AnyTool, input: unknown): Promise<unknown> {
  const fields = fileFields(tool);
  if (!fields.length || typeof input !== "object" || input === null) return input;
  const out = { ...(input as Record<string, unknown>) };
  const read = async (v: unknown) =>
    typeof v === "string" && v.length < 4096 && isAbsolute(v) && existsSync(v) ? (await readFile(v)).toString("base64") : v;
  for (const f of fields) {
    const v = out[f.name];
    out[f.name] = Array.isArray(v) ? await Promise.all(v.map(read)) : await read(v);
  }
  return out;
}

/** Write produced files and swap their base64 for a path, keeping agent context small. */
async function writeOutputFiles(output: unknown, outDir: string | undefined): Promise<unknown> {
  const files = filesOf(output);
  if (!files.length) return output;
  const dir = outDir ?? (await mkdtemp(join(tmpdir(), "toolshed-")));
  await mkdir(dir, { recursive: true });
  const written = [];
  for (const f of files) {
    const { name: stem, ext, base } = parse(parse(f.name).base || "output");
    let path = join(dir, base);
    for (let i = 1; existsSync(path); i++) path = join(dir, `${stem} (${i})${ext}`);
    const bytes = Buffer.from(f.base64, "base64");
    await writeFile(path, bytes, { flag: "wx" });
    written.push({ name: f.name, mimeType: f.mimeType, bytes: bytes.length, path });
  }
  return { ...(output as Record<string, unknown>), files: written };
}

/** MCP output schema: produced files carry a path instead of base64. */
function mcpOutput(tool: AnyTool): z.ZodType {
  if (!producesFiles(tool)) return tool.output;
  return (tool.output as unknown as z.ZodObject).extend({
    files: z
      .array(
        z.object({
          name: z.string(),
          mimeType: z.string(),
          bytes: z.number().int(),
          path: z.string().describe("Absolute path of the written file"),
        }),
      )
      .describe("Files written to disk"),
  });
}

/** Tools reachable from MCP: never browser-only. Network tools are listed, but only fetch with --allow-network. */
export function availableMeta(_allowNetwork: boolean) {
  return meta.filter((m) => m.runtime !== "browser");
}

export const snake = (id: string) => id.replace(/-/g, "_");

function jsonSchema(schema: z.ZodType, io: "input" | "output") {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: "any" }) as Record<string, unknown>;
  return rest as Tool["inputSchema"];
}

function directDescription(tool: AnyTool): string {
  const notes: string[] = [tool.short];
  notes.push("Deterministic and runs locally: use this instead of guessing or computing it yourself.");
  if (tool.sensitive) notes.push("Inputs may contain secrets; they are processed locally and never logged.");
  if (tool.primary) notes.push(`Main input: "${tool.primary}".`);
  if (fileFields(tool).length || producesFiles(tool)) notes.push(FILE_NOTE);
  return notes.join(" ");
}

function textSummary(out: unknown): string {
  const o = out as Record<string, unknown>;
  const head = [
    typeof o?.valid === "boolean" ? (o.valid ? "VALID." : "INVALID.") : "",
    typeof o?.summary === "string" ? o.summary : "",
  ]
    .filter(Boolean)
    .join(" ");
  // Include the full JSON so clients without structuredContent support still get everything.
  return `${head ? `${head}\n\n` : ""}${JSON.stringify(out, null, 2)}`;
}

const errorResult = (message: string): CallToolResult => ({
  isError: true,
  content: [{ type: "text", text: message }],
});

async function execute(
  id: string,
  input: unknown,
  allowNetwork: boolean,
  isolate?: ServerOptions["runIsolated"],
  outDir?: string,
): Promise<CallToolResult> {
  const m = metaById[id];
  if (!m || m.runtime === "browser") return errorResult(`Unknown tool "${id}". Use search_tools to find tool ids.`);
  const tool = await loadTool(id);
  if (!tool) return errorResult(`Tool "${id}" failed to load.`);
  let resolved: unknown;
  try {
    resolved = await resolveFileInputs(tool, input);
  } catch {
    return errorResult("read_failed: Couldn't read a file path given as input.");
  }
  const r =
    tool.heavy && isolate
      ? await isolate(id, resolved)
      : await runTool(tool, resolved, m.runtime === "network" && allowNetwork ? { fetch: globalThis.fetch } : {});
  if (!r.ok) {
    const e = r.error;
    const pos = e.line ? ` (line ${e.line}${e.column ? `, column ${e.column}` : ""})` : "";
    // Never echo input values back: only the tool's message, hint and zod paths.
    return errorResult(`${e.code}: ${e.message}${pos}${e.hint ? `\nHint: ${e.hint}` : ""}`);
  }
  let output: unknown;
  try {
    output = await writeOutputFiles(r.output, outDir);
  } catch (e) {
    return errorResult(`write_failed: Couldn't write the output file (${(e as NodeJS.ErrnoException).code ?? "error"}).`);
  }
  return {
    content: [{ type: "text", text: textSummary(output) }],
    structuredContent: output as Record<string, unknown>,
  };
}

const META_TOOLS: Tool[] = [
  {
    name: "search_tools",
    description:
      "Find a deterministic developer tool by keyword: JWT decode/verify, cron schedules, JSON formatting, webhook signatures, hashes, encodings and more. Use it before guessing at an encoding, signature, schedule or format, then call describe_tool and run_tool.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What you need, e.g. 'verify jwt' or 'cron next run'" },
        category: { type: "string", enum: CATEGORY_IDS, description: "Optional category filter" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
      },
      required: ["query"],
    },
  },
  {
    name: "describe_tool",
    description: "Get a tool's full input and output JSON Schema plus example inputs. Call before run_tool.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Tool id from search_tools, e.g. 'jwt-decoder'" } },
      required: ["id"],
    },
  },
  {
    name: "run_tool",
    description:
      "Run a tool with an input object matching its input schema. Returns structured output. Deterministic and runs locally; prefer it to computing hashes, signatures, schedules or conversions yourself.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Tool id, e.g. 'cron-explainer'" },
        input: { type: "object", description: "Input matching the tool's input schema (see describe_tool)" },
      },
      required: ["id", "input"],
    },
  },
];

export async function createServer(opts: ServerOptions = {}) {
  const allowNetwork = opts.allowNetwork ?? false;
  const available = availableMeta(allowNetwork);
  const search = createToolSearch(available);

  const directIds = new Set<string>();
  for (const m of available) {
    if (opts.all || opts.expose?.includes(m.id) || opts.categories?.includes(m.category)) directIds.add(m.id);
  }
  for (const id of opts.expose ?? []) {
    if (!metaById[id]) opts.log?.(`warning: --expose ${id}: unknown tool`);
    else if (!directIds.has(id)) opts.log?.(`warning: --expose ${id}: not available (network tool without --allow-network?)`);
  }
  if (directIds.size > 25) opts.log?.(`warning: exposing ${directIds.size} tools directly uses a lot of agent context`);

  const directTools: Tool[] = [];
  const bySnake = new Map<string, string>();
  for (const id of directIds) {
    const tool = (await loadTool(id)) as AnyTool;
    bySnake.set(snake(id), id);
    directTools.push({
      name: snake(id),
      title: tool.name,
      description: directDescription(tool),
      inputSchema: jsonSchema(tool.input, "input"),
      outputSchema: jsonSchema(mcpOutput(tool), "output") as Tool["outputSchema"],
      annotations: {
        readOnlyHint: !producesFiles(tool),
        openWorldHint: tool.runtime === "network",
        idempotentHint: true,
      },
    });
  }
  const useMeta = opts.meta ?? true;
  const listed = [...(useMeta ? META_TOOLS : []), ...directTools];

  const server = new Server({ name: "toolshed", version: VERSION }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listed }));

  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
    const { name } = req.params;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    opts.log?.(`call ${name}`); // never log arguments

    if (useMeta && name === "search_tools") {
      const query = typeof args.query === "string" ? args.query : "";
      const category = CATEGORY_IDS.includes(args.category as CategoryId) ? (args.category as CategoryId) : undefined;
      const limit = typeof args.limit === "number" ? Math.min(Math.max(1, args.limit), 50) : 10;
      const hits = search(query, { category, limit }).map(({ id, name: n, short, category: c }) => ({
        id,
        name: n,
        short,
        category: c,
      }));
      return {
        content: [{ type: "text", text: JSON.stringify(hits, null, 2) }],
        structuredContent: { tools: hits },
      };
    }
    if (useMeta && name === "describe_tool") {
      const id = String(args.id ?? "");
      const m = available.find((x) => x.id === id);
      if (!m) return errorResult(`Unknown tool "${id}". Use search_tools to find tool ids.`);
      const tool = (await loadTool(id)) as AnyTool;
      const description = {
        id,
        name: tool.name,
        short: tool.short,
        category: tool.category,
        sensitive: tool.sensitive ?? false,
        inputSchema: jsonSchema(tool.input, "input"),
        outputSchema: jsonSchema(mcpOutput(tool), "output"),
        ...(fileFields(tool).length || producesFiles(tool) ? { files: FILE_NOTE } : {}),
        examples: m.examples,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(description, null, 2) }],
        structuredContent: description,
      };
    }
    if (useMeta && name === "run_tool") {
      return execute(String(args.id ?? ""), args.input ?? {}, allowNetwork, opts.runIsolated, opts.outDir);
    }
    const id = bySnake.get(name);
    if (id) return execute(id, args, allowNetwork, opts.runIsolated, opts.outDir);
    return errorResult(`Unknown tool "${name}".`);
  });

  return server;
}
