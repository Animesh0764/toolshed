import type { z } from "zod";

/** A flat, UI/CLI-friendly description of one top-level input field. */
export interface FieldInfo {
  name: string;
  kind: "string" | "number" | "boolean" | "enum" | "string-array" | "json";
  description?: string;
  required: boolean;
  default?: unknown;
  options?: string[];
  min?: number;
  max?: number;
  integer?: boolean;
  meta: FieldMeta;
}

export interface FieldMeta {
  widget?: "code" | "text" | "textarea" | "file";
  /** File widget: accepted types for the picker, e.g. ".pdf,application/pdf". */
  accept?: string;
  lang?: string;
  secret?: boolean;
  /** Bytes matter (signed payloads): the CLI passes stdin through without trimming the final newline. */
  exact?: boolean;
  label?: string;
  placeholder?: string;
  /** Only show this field when another field has one of these values. */
  showWhen?: Record<string, unknown[]>;
}

interface ZodInternals {
  _zod: { def: Record<string, unknown> & { type: string }; bag?: Record<string, unknown> };
  description?: string;
  meta?: () => Record<string, unknown> | undefined;
}

const asInternal = (s: unknown) => s as ZodInternals;

export function fieldsOf(schema: z.ZodType): FieldInfo[] {
  const def = asInternal(schema)._zod.def;
  if (def.type !== "object") throw new Error("Tool input schema must be a z.object");
  const shape = (schema as unknown as { shape: Record<string, z.ZodType> }).shape;
  return Object.entries(shape).map(([name, field]) => describeField(name, field));
}

function describeField(name: string, field: z.ZodType): FieldInfo {
  let cur = asInternal(field);
  let description: string | undefined;
  let meta: FieldMeta = {};
  let required = true;
  let dflt: unknown;
  // Unwrap default/optional/nullable, collecting description + meta from any layer.
  for (let i = 0; i < 8; i++) {
    description ??= cur.description;
    const m = cur.meta?.();
    if (m) meta = { ...(m as FieldMeta), ...meta };
    const t = cur._zod.def.type;
    if (t === "default" || t === "prefault") {
      required = false;
      const dv = cur._zod.def.defaultValue;
      dflt = typeof dv === "function" ? (dv as () => unknown)() : dv;
      cur = asInternal(cur._zod.def.innerType);
    } else if (t === "optional" || t === "nullable") {
      required = false;
      cur = asInternal(cur._zod.def.innerType);
    } else break;
  }
  const def = cur._zod.def;
  const base: Omit<FieldInfo, "kind"> = { name, description, required, default: dflt, meta };
  switch (def.type) {
    case "string":
      return { ...base, kind: "string" };
    case "number": {
      const n = cur as unknown as { minValue?: number | null; maxValue?: number | null; isInt?: boolean };
      const finite = (v: number | null | undefined) =>
        typeof v === "number" && Number.isFinite(v) && Math.abs(v) < Number.MAX_SAFE_INTEGER ? v : undefined;
      return {
        ...base,
        kind: "number",
        min: finite(n.minValue),
        max: finite(n.maxValue),
        integer: n.isInt === true,
      };
    }
    case "boolean":
      return { ...base, kind: "boolean" };
    case "enum":
      return { ...base, kind: "enum", options: Object.values(def.entries as Record<string, string>) };
    case "array": {
      const el = asInternal(def.element)._zod.def;
      if (el.type === "string") return { ...base, kind: "string-array" };
      // Arrays of enum values are string lists with allowed options (days of the week, flags…).
      if (el.type === "enum")
        return { ...base, kind: "string-array", options: Object.values(el.entries as Record<string, string>) };
      return { ...base, kind: "json" };
    }
    default:
      return { ...base, kind: "json" };
  }
}

export function isSecretField(f: FieldInfo): boolean {
  // Whole-word match on the camelCase tail: "key", "apiKey", "token" yes; "keyFormat" no.
  return (
    f.meta.secret === true ||
    /(^|[a-z0-9])(secret|key|token|password|passphrase)$/i.test(
      f.name
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .split(" ")
        .pop() ?? "",
    )
  );
}
