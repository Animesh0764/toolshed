import { type ParseArgsConfig, parseArgs } from "node:util";
import type { FieldInfo } from "@toolshed/core";

export const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export class UsageError extends Error {}

export interface ParsedToolArgs {
  input: Record<string, unknown>;
  positional?: string;
  /** All positionals; more than one only when the primary field takes a list of files. */
  positionals: string[];
  /** --out-dir: where produced files are written (default: current directory). */
  outDir?: string;
  json: boolean;
  raw: boolean;
  help: boolean;
}

/** Build parseArgs options from the tool's input fields and parse argv into a tool input object. */
export function parseToolArgs(argv: string[], fields: FieldInfo[], primary?: string): ParsedToolArgs {
  const options: NonNullable<ParseArgsConfig["options"]> = {
    json: { type: "boolean" },
    raw: { type: "boolean" },
    help: { type: "boolean", short: "h" },
    "out-dir": { type: "string" },
  };
  const primaryField = fields.find((f) => f.name === primary);
  const multiPositional = primaryField?.meta.widget === "file" && primaryField.kind === "string-array";
  for (const f of fields) {
    const flag = kebab(f.name);
    if (f.kind === "boolean") {
      options[flag] = { type: "boolean" };
      options[`no-${flag}`] = { type: "boolean" };
    } else {
      options[flag] = { type: "string", multiple: f.kind === "string-array" };
    }
  }
  // The only short option is -h, so any other "-x…" token is a value: negative numbers ("-42",
  // "--offset -5") or values like "-rw-r--r--" that would otherwise be read as short options.
  const args: string[] = [];
  const negatives: string[] = [];
  const endOfOptions = argv.indexOf("--");
  argv.forEach((tok, i) => {
    // Also anything starting with dashes that isn't --name or --name=value, e.g. "-----BEGIN CERTIFICATE-----".
    if (
      (endOfOptions === -1 || i < endOfOptions) &&
      (/^-[^-h]|^-h./.test(tok) || (/^--/.test(tok) && !/^--[a-z][a-z0-9-]*(=|$)/.test(tok)))
    ) {
      const prev = args[args.length - 1];
      const opt = prev?.startsWith("--") && !prev.includes("=") ? options[prev.slice(2)] : undefined;
      if (opt?.type === "string") args[args.length - 1] = `${prev}=${tok}`;
      else negatives.push(tok);
    } else args.push(tok);
  });
  if (negatives.length) args.push(...(args.includes("--") ? [] : ["--"]), ...negatives);

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (e) {
    throw new UsageError((e as Error).message.replace(/\. To specify a positional.*$/s, "."));
  }
  const v = parsed.values as Record<string, unknown>;
  if (parsed.positionals.length > 1 && !multiPositional)
    throw new UsageError(`Expected at most one positional argument, got ${parsed.positionals.length}.`);

  const input: Record<string, unknown> = {};
  for (const f of fields) {
    const flag = kebab(f.name);
    if (f.kind === "boolean") {
      if (v[flag]) input[f.name] = true;
      if (v[`no-${flag}`]) input[f.name] = false;
      continue;
    }
    const raw = v[flag];
    if (raw === undefined) continue;
    switch (f.kind) {
      case "number": {
        const n = Number(raw);
        if (raw === "" || Number.isNaN(n)) throw new UsageError(`--${flag} must be a number.`);
        input[f.name] = n;
        break;
      }
      case "enum":
        if (!f.options?.includes(raw as string)) {
          throw new UsageError(`--${flag} must be one of: ${f.options?.join(", ")}.`);
        }
        input[f.name] = raw;
        break;
      case "string-array": {
        // Repeatable flag; commas also separate values (--days MON,TUE), except file paths, which may contain commas.
        const list = (raw as string[])
          .flatMap((x) => (f.meta.widget === "file" ? [x] : x.split(",")))
          .map((x) => x.trim())
          .filter(Boolean);
        const bad = f.options ? list.filter((x) => !f.options?.includes(x)) : [];
        if (bad.length) throw new UsageError(`--${flag}: ${bad.join(", ")} not allowed; choose from ${f.options?.join(", ")}.`);
        input[f.name] = list;
        break;
      }
      case "json":
        try {
          input[f.name] = JSON.parse(raw as string);
        } catch {
          throw new UsageError(`--${flag} must be valid JSON.`);
        }
        break;
      default:
        input[f.name] = raw;
    }
  }
  return {
    input,
    positional: parsed.positionals[0],
    positionals: parsed.positionals,
    outDir: typeof v["out-dir"] === "string" ? (v["out-dir"] as string) : undefined,
    json: Boolean(v.json),
    raw: Boolean(v.raw),
    help: Boolean(v.help),
  };
}
