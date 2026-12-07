import { type FieldInfo, isSecretField } from "@toolshed/core";

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const envName = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase();

function shellQuote(s: string): string {
  if (s === "") return "''";
  if (/^[\w@%+=:,./-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'"'"'`)}'`;
}

/** The exact `npx toolshed-cli …` command for this input. Secret fields become "$ENV_VAR" placeholders. */
export function cliCommand(
  id: string,
  alias: string | undefined,
  primary: string | undefined,
  fields: FieldInfo[],
  input: Record<string, unknown>,
): string {
  const parts = ["npx", "toolshed-cli", alias ?? id];
  for (const f of fields) {
    const v = input[f.name];
    if (v === undefined || v === "" || (f.default !== undefined && JSON.stringify(v) === JSON.stringify(f.default))) continue;
    const secret = isSecretField(f);
    if (f.name === primary) {
      const text = String(v);
      parts.splice(3, 0, secret ? `"$${envName(f.name)}"` : text.includes("\n") || text.length > 200 ? "-" : shellQuote(text));
      continue;
    }
    const flag = `--${kebab(f.name)}`;
    if (secret) parts.push(flag, `"$${envName(f.name)}"`);
    else if (f.kind === "boolean") parts.push(v ? flag : `--no-${kebab(f.name)}`);
    else if (Array.isArray(v)) for (const x of v) parts.push(flag, shellQuote(String(x)));
    else parts.push(flag, shellQuote(typeof v === "object" ? JSON.stringify(v) : String(v)));
  }
  const cmd = parts.join(" ");
  // Long or multi-line primary input is piped instead of quoted.
  return primary && parts[3] === "-" ? `pbpaste | ${cmd}` : cmd;
}

export function mcpExample(id: string, input: Record<string, unknown>, fields: FieldInfo[]): string {
  const redacted: Record<string, unknown> = {};
  for (const f of fields) {
    const v = input[f.name];
    if (v === undefined) continue;
    redacted[f.name] = isSecretField(f) && v !== "" ? "<redacted>" : v;
  }
  return JSON.stringify({ tool: "run_tool", arguments: { id, input: redacted } }, null, 2);
}
