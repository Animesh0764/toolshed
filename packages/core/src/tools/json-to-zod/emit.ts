import { isIdent, type Named, nameObjects, splitNull, type T } from "../../lib/infer";

export interface ZodOptions {
  rootName: string;
  version: "4" | "3";
  formats: boolean;
  integers: boolean;
  strict: boolean;
}

function str(t: Extract<T, { kind: "string" }>, o: ZodOptions): string {
  if (!o.formats || !t.formats.size) return "z.string()";
  const f = t.formats.has("datetime")
    ? "datetime"
    : t.formats.has("date")
      ? "date"
      : t.formats.has("uuid")
        ? "uuid"
        : t.formats.has("email")
          ? "email"
          : "url";
  if (o.version === "4")
    return {
      datetime: "z.iso.datetime({ offset: true })",
      date: "z.iso.date()",
      uuid: "z.uuid()",
      email: "z.email()",
      url: "z.url()",
    }[f];
  return {
    datetime: "z.string().datetime({ offset: true })",
    date: "z.string().date()",
    uuid: "z.string().uuid()",
    email: "z.string().email()",
    url: "z.string().url()",
  }[f];
}

export function zodExpr(t: T, o: ZodOptions): string {
  const { nullable, base } = splitNull(t);
  if (nullable && base.kind === "unknown" && t.kind !== "union") return "z.null()";
  const inner = ((): string => {
    switch (base.kind) {
      case "string":
        return str(base, o);
      case "integer":
        return o.integers ? "z.number().int()" : "z.number()";
      case "number":
        return "z.number()";
      case "boolean":
        return "z.boolean()";
      case "null":
        return "z.null()";
      case "unknown":
        return "z.unknown()";
      case "array":
        return `z.array(${zodExpr(base.of, o)})`;
      case "object":
        return `${base.name}Schema`;
      case "union":
        return `z.union([${base.types.map((m) => zodExpr(m, o)).join(", ")}])`;
    }
  })();
  return nullable ? `${inner}.nullable()` : inner;
}

export function emitZod(root: T, isArray: boolean, o: ZodOptions): { code: string; count: number } {
  // Children first: consts must be defined before use. A non-object root keeps its name for the alias.
  const named: Named[] = nameObjects(root, root.kind === "object" ? o.rootName : `${o.rootName}Item`);
  const objFn = o.strict ? (o.version === "4" ? "z.strictObject" : "z.object") : "z.object";
  const strictTail = o.strict && o.version === "3" ? ".strict()" : "";
  const blocks = named.map(({ name, type }) => {
    const lines = [...type.fields].map(
      ([k, f]) =>
        `  ${k === "__proto__" ? '["__proto__"]' : isIdent(k) ? k : JSON.stringify(k)}: ${zodExpr(f.type, o)}${f.optional ? ".optional()" : ""},`,
    );
    return `export const ${name}Schema = ${objFn}({\n${lines.join("\n")}\n})${strictTail};\nexport type ${name} = z.infer<typeof ${name}Schema>;`;
  });
  const rootIsObject = root.kind === "object" && !!named.length;
  if (!rootIsObject) {
    const expr = zodExpr(root, o);
    blocks.push(
      `export const ${o.rootName}Schema = ${isArray ? `z.array(${expr})` : expr};\nexport type ${o.rootName} = z.infer<typeof ${o.rootName}Schema>;`,
    );
  } else if (isArray)
    blocks.push(
      `export const ${o.rootName}ListSchema = z.array(${o.rootName}Schema);\nexport type ${o.rootName}List = z.infer<typeof ${o.rootName}ListSchema>;`,
    );
  const imp = o.version === "4" ? 'import { z } from "zod";' : 'import { z } from "zod"; // zod 3';
  return { code: `${imp}\n\n${blocks.join("\n\n")}`, count: blocks.length };
}
