import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AnyTool,
  CATEGORIES,
  createToolSearch,
  type FieldInfo,
  fieldsOf,
  filesOf,
  formatBytes,
  producesFiles,
  type RunResult,
  runTool,
  type ToolMeta,
} from "@toolshed/core";
import { idByName, meta } from "@toolshed/core/meta";
import { loadTool } from "@toolshed/core/registry";
import pc from "picocolors";
import pkg from "../package.json" with { type: "json" };
import { kebab, parseToolArgs, UsageError } from "./args";
import { primaryOutput, renderPretty } from "./render";

export const EXIT = { ok: 0, invalid: 1, usage: 2, tool: 3, network: 4 } as const;

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
  readStdin: () => Promise<string>;
  /** Runs `heavy` tools out of process with a timeout (worker thread). Absent: run inline. */
  runIsolated?: (id: string, input: unknown) => Promise<RunResult>;
  stdinIsTTY: boolean;
  color?: boolean;
  fetch?: typeof fetch;
  /** Injectable clock (tests). */
  now?: () => Date;
  /**
   * Writes a produced file without overwriting: returns the path actually used. Absent (tests): files
   * are listed but not written.
   */
  writeFile?: (dir: string, name: string, bytes: Uint8Array) => Promise<string>;
}

const isFileField = (f: FieldInfo | undefined) => f?.meta.widget === "file";

/** A file field's CLI value is a path (or @path); anything that isn't an existing file is taken as base64. */
async function fileArg(v: string): Promise<string> {
  const p = v.startsWith("@") && v.length > 1 ? v.slice(1) : v;
  if (p.length < 4096 && existsSync(p)) return (await readFile(p)).toString("base64");
  return v;
}

const VERSION = pkg.version;
const cliTools = (): ToolMeta[] => meta.filter((m) => m.runtime !== "browser");

function usage(): string {
  return `${pc.bold("toolshed")} - developer tools in your terminal

${pc.bold("Usage")}
  toolshed <tool> [input] [--flags]   run a tool (input: text, - for stdin, @path to read a file)
  toolshed list [--category <id>]     list tools
  toolshed search <query>             find a tool
  toolshed describe <tool>            show a tool's flags and schema

${pc.bold("Output")}  pretty by default · --json exact JSON · --raw primary text only
${pc.bold("Exit")}    0 ok · 1 valid:false · 2 bad input · 3 tool error · 4 network error

Examples
  toolshed jwt eyJhbGciOi… --key "$JWT_SECRET"
  cat payload.json | toolshed json - --sort-keys
  toolshed cron "*/15 9-18 * * 1-5" --timezones UTC --timezones Asia/Kolkata`;
}

function toolHelp(tool: AnyTool): string {
  const fields = fieldsOf(tool.input);
  const lines = [
    `${pc.bold(tool.name)} (${tool.id}${tool.aliases?.length ? `, alias: ${tool.aliases.join(", ")}` : ""})`,
    tool.short,
    "",
  ];
  lines.push(
    pc.bold("Usage"),
    `  toolshed ${tool.aliases?.[0] ?? tool.id}${
      tool.primary
        ? isFileField(fields.find((f) => f.name === tool.primary))
          ? fields.find((f) => f.name === tool.primary)?.kind === "string-array"
            ? " <file> [file…]"
            : " <file>"
          : ` <${kebab(tool.primary)}|-|@file>`
        : ""
    } [flags]`,
    "",
  );
  lines.push(pc.bold("Flags"));
  for (const f of fields) {
    const flag =
      f.kind === "boolean"
        ? `--[no-]${kebab(f.name)}`
        : `--${kebab(f.name)} <${f.kind === "enum" ? f.options?.join("|") : isFileField(f) ? "path" : f.kind === "string-array" ? "value…" : f.kind}>`;
    const extra = [
      f.name === tool.primary ? "positional" : "",
      f.default !== undefined && f.default !== "" ? `default: ${JSON.stringify(f.default)}` : "",
      f.kind === "string-array" ? "repeatable" : "",
      f.required && f.name !== tool.primary ? "required" : "",
    ].filter(Boolean);
    lines.push(`  ${flag.padEnd(34)} ${f.description ?? ""}${extra.length ? pc.dim(` (${extra.join(", ")})`) : ""}`);
  }
  lines.push(
    `  ${"--json".padEnd(34)} print the exact output JSON`,
    `  ${"--raw".padEnd(34)} print only the primary text output`,
  );
  if (fields.some(isFileField) || producesFiles(tool.output))
    lines.push(`  ${"--out-dir <path>".padEnd(34)} where to write produced files (default: current directory)`);
  if (tool.examples[0]) lines.push("", pc.bold("Example input"), `  ${JSON.stringify(tool.examples[0].input)}`);
  return lines.join("\n");
}

export async function main(argv: string[], io: Io): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    io.out(usage());
    return cmd ? EXIT.ok : EXIT.usage;
  }
  if (cmd === "--version" || cmd === "-v") {
    io.out(VERSION);
    return EXIT.ok;
  }
  if (cmd === "list") {
    const ci = rest.indexOf("--category");
    const cat = ci >= 0 ? rest[ci + 1] : undefined;
    if (cat && !CATEGORIES.some((c) => c.id === cat)) {
      io.err(`Unknown category "${cat}". Categories: ${CATEGORIES.map((c) => c.id).join(", ")}`);
      return EXIT.usage;
    }
    const list = cliTools().filter((m) => !cat || m.category === cat);
    if (rest.includes("--json"))
      io.out(JSON.stringify(list.map(({ id, name, short, category, aliases }) => ({ id, name, short, category, aliases }))));
    else for (const m of list) io.out(`${pc.bold(m.id.padEnd(28))} ${m.short}`);
    return EXIT.ok;
  }
  if (cmd === "search") {
    const q = rest.filter((a) => !a.startsWith("--")).join(" ");
    const hits = createToolSearch(cliTools())(q, { limit: 10 });
    if (rest.includes("--json")) io.out(JSON.stringify(hits));
    else if (!hits.length) io.err(`No tools match "${q}".`);
    else for (const h of hits) io.out(`${pc.bold(h.id.padEnd(28))} ${h.short}`);
    return EXIT.ok;
  }
  if (cmd === "describe") {
    const tool = await resolve(rest[0], io);
    if (!tool) return EXIT.usage;
    io.out(toolHelp(tool));
    return EXIT.ok;
  }

  const tool = await resolve(cmd, io);
  if (!tool) return EXIT.usage;
  return runCommand(tool, rest, io);
}

async function resolve(name: string | undefined, io: Io): Promise<AnyTool | undefined> {
  const id = name ? idByName[name] : undefined;
  const m = id ? meta.find((x) => x.id === id) : undefined;
  if (!m || m.runtime === "browser") {
    const hits = name ? createToolSearch(cliTools())(name, { limit: 3 }) : [];
    io.err(
      `Unknown tool "${name ?? ""}".${hits.length ? ` Did you mean: ${hits.map((h) => h.id).join(", ")}?` : ""} Run "toolshed list".`,
    );
    return undefined;
  }
  return loadTool(m.id);
}

async function runCommand(tool: AnyTool, argv: string[], io: Io): Promise<number> {
  const fields = fieldsOf(tool.input);
  let args: ReturnType<typeof parseToolArgs>;
  try {
    args = parseToolArgs(argv, fields, tool.primary);
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`${pc.red("error")} ${e.message}\nRun "toolshed describe ${tool.id}" for flags.`);
      return EXIT.usage;
    }
    throw e;
  }
  if (args.help) {
    io.out(toolHelp(tool));
    return EXIT.ok;
  }

  const input = { ...args.input };
  const primaryField = fields.find((f) => f.name === tool.primary);
  if (tool.primary && isFileField(primaryField)) {
    // Files: positionals are paths, read as bytes. Stdin isn't supported for binary input.
    if (args.positionals.includes("-")) {
      io.err(`${pc.red("error")} ${tool.id} reads files from paths, not stdin. Pass the file path.`);
      return EXIT.usage;
    }
    if (args.positionals.length)
      input[tool.primary] = primaryField?.kind === "string-array" ? args.positionals : args.positionals[0];
  } else if (tool.primary) {
    let value: string | undefined = args.positional;
    try {
      if (value === "-" || (value === undefined && !io.stdinIsTTY && input[tool.primary] === undefined)) {
        const stdin = await io.readStdin();
        const exact = fieldsOf(tool.input).find((f) => f.name === tool.primary)?.meta.exact;
        // `echo` adds a newline that almost nobody means, except where the exact bytes are the point.
        value = exact ? stdin : stdin.replace(/\r?\n$/, "");
      } else if (value?.startsWith("@") && value.length > 1 && existsSync(value.slice(1))) {
        // @path reads a file only when it exists, so literal inputs like "@daily" still work.
        value = await readFile(value.slice(1), "utf8");
      }
    } catch (e) {
      io.err(`${pc.red("error")} Could not read ${value}: ${(e as NodeJS.ErrnoException).code ?? "read failed"}`);
      return EXIT.usage;
    }
    if (value !== undefined) {
      // Positionals arrive as text; a numeric main field (an amount, a CTC) needs a number.
      if (primaryField?.kind === "number") {
        const n = Number(value.replace(/[,_\s]/g, ""));
        if (!value.trim() || Number.isNaN(n)) {
          io.err(`${pc.red("error")} ${kebab(tool.primary)} must be a number.`);
          return EXIT.usage;
        }
        input[tool.primary] = n;
      } else input[tool.primary] = value;
    }
  } else if (args.positional !== undefined) {
    io.err(`${pc.red("error")} ${tool.id} takes no positional input. Use flags.`);
    return EXIT.usage;
  }

  // File fields (positional or flags): paths become base64 content.
  for (const f of fields.filter(isFileField)) {
    const v = input[f.name];
    try {
      if (typeof v === "string") input[f.name] = await fileArg(v);
      else if (Array.isArray(v)) input[f.name] = await Promise.all(v.map((x) => fileArg(String(x))));
    } catch (e) {
      io.err(
        `${pc.red("error")} Could not read a file for --${kebab(f.name)}: ${(e as NodeJS.ErrnoException).code ?? "read failed"}`,
      );
      return EXIT.usage;
    }
  }

  // Other multi-line string flags (a diff's second side, a schema…) accept @path too.
  for (const f of fieldsOf(tool.input)) {
    const v = input[f.name];
    if (f.name === tool.primary || f.kind !== "string" || typeof v !== "string" || isFileField(f)) continue;
    if (!["code", "textarea"].includes(f.meta.widget ?? "") || !v.startsWith("@") || v.length < 2 || !existsSync(v.slice(1)))
      continue;
    try {
      input[f.name] = await readFile(v.slice(1), "utf8");
    } catch (e) {
      io.err(`${pc.red("error")} Could not read ${v}: ${(e as NodeJS.ErrnoException).code ?? "read failed"}`);
      return EXIT.usage;
    }
  }

  if (tool.runtime === "network" && io.fetch) {
    io.err(pc.dim("This tool makes a network request to the URL you gave."));
  }
  const result: RunResult =
    tool.heavy && io.runIsolated
      ? await io.runIsolated(tool.id, input)
      : await runTool(tool, input, {
          ...(io.fetch && tool.runtime === "network" ? { fetch: io.fetch } : {}),
          ...(io.now ? { now: io.now } : {}),
        });

  if (!result.ok) {
    const e = result.error;
    if (args.json) io.out(JSON.stringify({ error: e }));
    else {
      // Never echo input values: messages come from the tool and zod paths only.
      const pos = e.line ? ` (line ${e.line}${e.column ? `, column ${e.column}` : ""})` : "";
      io.err(`${pc.red("error")} ${e.message}${pos}${e.hint ? `\n${pc.dim(`hint: ${e.hint}`)}` : ""}`);
    }
    if (e.code === "invalid_input") return EXIT.usage;
    if (e.code === "network_error" || e.code === "network_disabled") return EXIT.network;
    return EXIT.tool;
  }

  const out = result.output;
  const produced = filesOf(out);
  if (args.json) io.out(JSON.stringify(out, null, 2));
  else if (produced.length) {
    // Produced files go to disk; the terminal gets the summary and the paths.
    const dir = args.outDir ?? ".";
    const written: string[] = [];
    for (const f of produced) {
      const bytes = Buffer.from(f.base64, "base64");
      const path = io.writeFile ? await io.writeFile(dir, f.name, bytes) : join(dir, f.name);
      written.push(path);
      if (!args.raw)
        io.out(`${pc.green("✓")} ${io.writeFile ? "wrote" : "would write"} ${path} ${pc.dim(`(${formatBytes(bytes.length)})`)}`);
    }
    if (args.raw) io.out(written.join("\n"));
    else io.out(renderPretty(out));
  } else if (args.raw) io.out(primaryOutput(out) ?? JSON.stringify(out));
  else io.out(renderPretty(out));
  const valid = (out as { valid?: unknown })?.valid;
  return valid === false ? EXIT.invalid : EXIT.ok;
}
