import { isIdent, type Named, nameObjects, readingOrder, type T } from "../../lib/infer";

export interface TsOptions {
  rootName: string;
  style: "interface" | "type";
  readonly: boolean;
  exported: boolean;
}

export function tsType(t: T): string {
  switch (t.kind) {
    case "string":
      return "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "unknown":
      return "unknown";
    case "array": {
      const inner = tsType(t.of);
      return t.of.kind === "union" ? `(${inner})[]` : `${inner}[]`;
    }
    case "object":
      return t.name ?? "Record<string, unknown>";
    case "union": {
      // null last, as people write it
      const parts = [...new Set(t.types.map(tsType))];
      return [...parts.filter((p) => p !== "null"), ...parts.filter((p) => p === "null")].join(" | ");
    }
  }
}

export function emitTs(root: T, isArray: boolean, o: TsOptions): { code: string; count: number } {
  const named: Named[] = readingOrder(root, nameObjects(root, root.kind === "object" ? o.rootName : `${o.rootName}Item`));
  const ex = o.exported ? "export " : "";
  const ro = o.readonly ? "readonly " : "";
  const blocks = named.map(({ name, type }) => {
    const lines = [...type.fields].map(
      ([k, f]) => `  ${ro}${isIdent(k) ? k : JSON.stringify(k)}${f.optional ? "?" : ""}: ${tsType(f.type)};`,
    );
    const body = lines.length ? `{\n${lines.join("\n")}\n}` : "{}";
    return o.style === "interface" ? `${ex}interface ${name} ${body}` : `${ex}type ${name} = ${body};`;
  });
  if (!named.length || root.kind !== "object") {
    // Root isn't an object (array of primitives, string, …): alias it.
    blocks.unshift(`${ex}type ${o.rootName} = ${tsType(isArray ? { kind: "array", of: root } : root)};`);
  } else if (isArray) blocks.unshift(`${ex}type ${o.rootName}List = ${o.rootName}[];`);
  return { code: blocks.join("\n\n"), count: blocks.length };
}
