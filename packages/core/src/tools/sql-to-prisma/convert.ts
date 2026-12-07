import { pascal } from "../../lib/infer";
import type { Column, Enum, ForeignKey, Table } from "./ddl";

export type Dialect = "postgresql" | "mysql" | "sqlite";

const camel = (s: string) => {
  const p = pascal(s);
  return p ? p[0]?.toLowerCase() + p.slice(1) : s;
};
/** Table name → singular model name: users → user, order_items → order_item, categories → category, addresses → address. */
const singular = (t: string) => {
  const parts = t.split("_");
  const last = parts.pop() as string;
  const one = /ies$/i.test(last)
    ? `${last.slice(0, -3)}y`
    : /(ss|x|ch|sh)es$/i.test(last)
      ? last.slice(0, -2)
      : /(ss|us|is)$/i.test(last)
        ? last
        : /s$/i.test(last)
          ? last.slice(0, -1)
          : last;
  return [...parts, one].join("_");
};
const plural = (s: string) => (/(s|x|z|ch|sh)$/.test(s) ? `${s}es` : /[^aeiou]y$/.test(s) ? `${s.slice(0, -1)}ies` : `${s}s`);
const IDENT = /^[A-Za-z][A-Za-z0-9_]*$/;
const unquoteDefault = (d: string) => d.replace(/::[\w\s"[\]]+$/, "").trim();
const isNow = (d: string) =>
  /^(now\(\)|current_timestamp(\(\d*\))?|localtimestamp|transaction_timestamp\(\)|statement_timestamp\(\)|clock_timestamp\(\)|datetime\('now'\)|getdate\(\))$/i.test(
    unquoteDefault(d),
  );
const isUuidGen = (d: string) => /^(gen_random_uuid|uuid_generate_v4|uuid)\(\)$/i.test(unquoteDefault(d));
const strLit = (d: string): string | undefined => {
  const m = /^'((?:[^']|'')*)'$/.exec(unquoteDefault(d));
  return m ? (m[1] as string).replace(/''/g, "'") : undefined;
};
const numLit = (d: string) =>
  /^-?\d+(\.\d+)?$/.test(unquoteDefault(d).replace(/^\((.*)\)$/, "$1"))
    ? unquoteDefault(d).replace(/^\((.*)\)$/, "$1")
    : undefined;

interface Ctx {
  dialect: Dialect;
  enums: Enum[];
  warnings: Set<string>;
  /** Enums synthesized from MySQL ENUM(...) / SQLite CHECK IN lists. */
  extraEnums: Enum[];
}

// ─────────────────────────────── Prisma ───────────────────────────────

interface PType {
  type: string;
  attrs: string[];
  enumName?: string;
}

function prismaType(c: Column, table: Table, x: Ctx): PType {
  const t = c.type.replace(/^"|"$/g, "");
  const a = c.args;
  const d = x.dialect;
  const pgEnum = x.enums.find((e) => e.name === t || e.name.toLowerCase() === t);
  if (pgEnum) return { type: pascal(pgEnum.name), attrs: [], enumName: pgEnum.name };
  if (d === "mysql" && t === "enum") {
    const name = `${pascal(singular(table.name))}${pascal(c.name)}`;
    x.extraEnums.push({ name, values: a });
    return { type: name, attrs: [], enumName: name };
  }
  const u = c.unsigned && d === "mysql" ? "Unsigned" : "";
  const sized = (attr: string, def?: string) =>
    a.length ? `@db.${attr}(${a.join(", ")})` : def !== undefined ? def : `@db.${attr}`;
  if (d === "sqlite") {
    if (/int/.test(t)) return { type: /big/.test(t) ? "BigInt" : "Int", attrs: [] };
    if (/char|clob|text|uuid/.test(t)) return { type: "String", attrs: [] };
    if (/real|floa|doub/.test(t)) return { type: "Float", attrs: [] };
    if (/bool/.test(t)) return { type: "Boolean", attrs: [] };
    if (/date|time/.test(t)) return { type: "DateTime", attrs: [] };
    if (/blob/.test(t) || t === "") return { type: "Bytes", attrs: [] };
    if (/numeric|decimal/.test(t)) return { type: "Decimal", attrs: [] };
    if (/json/.test(t)) return { type: "Json", attrs: [] };
    return { type: "String", attrs: [] };
  }
  const pg = d === "postgresql";
  switch (t) {
    case "smallint":
    case "int2":
      return { type: "Int", attrs: [u ? `@db.${u}SmallInt` : "@db.SmallInt"] };
    case "smallserial":
    case "serial2":
      return { type: "Int", attrs: ["@db.SmallInt"] };
    case "int":
    case "integer":
    case "int4":
    case "serial":
    case "serial4":
      return { type: "Int", attrs: u ? [`@db.${u}Int`] : [] };
    case "mediumint":
      return { type: "Int", attrs: [u ? `@db.${u}MediumInt` : "@db.MediumInt"] };
    case "tinyint":
      if (a[0] === "1") return { type: "Boolean", attrs: [] };
      return { type: "Int", attrs: [u ? `@db.${u}TinyInt` : "@db.TinyInt"] };
    case "bigint":
    case "int8":
    case "bigserial":
    case "serial8":
      return { type: "BigInt", attrs: u ? [`@db.${u}BigInt`] : [] };
    case "boolean":
    case "bool":
      return { type: "Boolean", attrs: [] };
    case "bit":
      return pg
        ? { type: "String", attrs: [sized("Bit")] }
        : a[0] === "1" || !a.length
          ? { type: "Boolean", attrs: [] }
          : { type: "Bytes", attrs: [sized("Bit")] };
    case "numeric":
    case "decimal":
      return { type: "Decimal", attrs: [sized("Decimal", pg ? "@db.Decimal" : "")].filter(Boolean) };
    case "real":
    case "float4":
      return { type: "Float", attrs: [pg ? "@db.Real" : "@db.Float"] };
    case "float":
      return { type: "Float", attrs: pg ? [] : ["@db.Float"] };
    case "double precision":
    case "float8":
    case "double":
      return { type: "Float", attrs: [] };
    case "money":
      return { type: "Decimal", attrs: ["@db.Money"] };
    case "text":
      return { type: "String", attrs: pg ? [] : ["@db.Text"] };
    case "tinytext":
    case "mediumtext":
    case "longtext":
      return { type: "String", attrs: [`@db.${pascal(t.replace("text", "_text"))}`] };
    case "varchar":
    case "character varying":
    case "nvarchar":
      return { type: "String", attrs: [sized("VarChar", pg ? "" : "@db.VarChar(191)")].filter(Boolean) };
    case "char":
    case "character":
    case "bpchar":
      return { type: "String", attrs: [sized("Char")] };
    case "citext":
      return { type: "String", attrs: ["@db.Citext"] };
    case "uuid":
      return { type: "String", attrs: ["@db.Uuid"] };
    case "json":
      return { type: "Json", attrs: pg ? ["@db.Json"] : [] };
    case "jsonb":
      return { type: "Json", attrs: [] };
    case "bytea":
      return { type: "Bytes", attrs: [] };
    case "blob":
    case "tinyblob":
    case "mediumblob":
    case "longblob":
    case "binary":
    case "varbinary":
      return {
        type: "Bytes",
        attrs: [
          t === "blob"
            ? "@db.Blob"
            : `@db.${pascal(t.replace("blob", "_blob"))}${/binary/.test(t) && a.length ? `(${a.join(", ")})` : ""}`,
        ],
      };
    case "date":
      return { type: "DateTime", attrs: ["@db.Date"] };
    case "timestamp":
    case "timestamp without time zone":
      if (!pg) return { type: "DateTime", attrs: [`@db.Timestamp(${a[0] ?? 0})`] };
      return { type: "DateTime", attrs: a[0] === "3" ? [] : [`@db.Timestamp(${a[0] ?? 6})`] };
    case "timestamptz":
    case "timestamp with time zone":
      return { type: "DateTime", attrs: [`@db.Timestamptz(${a[0] ?? 6})`] };
    case "datetime":
      return { type: "DateTime", attrs: a[0] === "3" ? [] : [`@db.DateTime(${a[0] ?? 0})`] };
    case "time":
    case "time without time zone":
      return { type: "DateTime", attrs: [`@db.Time(${a[0] ?? (pg ? 6 : 0)})`] };
    case "timetz":
    case "time with time zone":
      return { type: "DateTime", attrs: [`@db.Timetz(${a[0] ?? 6})`] };
    case "year":
      return { type: "Int", attrs: ["@db.Year"] };
    case "inet":
      return { type: "String", attrs: ["@db.Inet"] };
    case "xml":
      return { type: "String", attrs: ["@db.Xml"] };
  }
  x.warnings.add(`Column type ${c.type} isn't supported by Prisma; it's mapped to Unsupported("${c.type}").`);
  return { type: `Unsupported("${c.type}${a.length ? `(${a.join(",")})` : ""}")`, attrs: [] };
}

function prismaDefault(c: Column, p: PType, x: Ctx): string | undefined {
  if (c.autoIncrement || /serial/.test(c.type)) return "@default(autoincrement())";
  const d = c.default;
  if (d === undefined || /^null$/i.test(d)) return undefined;
  if (/^nextval\(/i.test(d)) return "@default(autoincrement())";
  if (c.array && strLit(d) === "{}") return "@default([])";
  if (/^array\[\]$/i.test(unquoteDefault(d))) return "@default([])";
  if (isNow(d) && p.type === "DateTime") return "@default(now())";
  if (isUuidGen(d)) return `@default(dbgenerated("${unquoteDefault(d)}"))`;
  const s = strLit(d);
  if (p.enumName) {
    const e = [...x.enums, ...x.extraEnums].find((y) => y.name === p.enumName);
    const v = s ?? unquoteDefault(d);
    if (e?.values.includes(v)) return `@default(${enumValueName(v)})`;
  }
  if (p.type === "Boolean") {
    const v = (s ?? unquoteDefault(d)).toLowerCase();
    if (["true", "1", "t", "b'1'"].includes(v)) return "@default(true)";
    if (["false", "0", "f", "b'0'"].includes(v)) return "@default(false)";
  }
  const n = numLit(s ?? d);
  if (n !== undefined && ["Int", "BigInt", "Float", "Decimal"].includes(p.type)) return `@default(${n})`;
  if (s !== undefined && p.type === "String") return `@default(${JSON.stringify(s)})`;
  if (s !== undefined && p.type === "Json") return `@default(${JSON.stringify(s)})`;
  return `@default(dbgenerated(${JSON.stringify(unquoteDefault(d))}))`;
}

const enumValueName = (v: string) => (IDENT.test(v) ? v : v.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1") || "_");

function enumBlock(e: Enum, naming: boolean): string {
  const name = pascal(e.name);
  const lines = e.values.map((v) => (IDENT.test(v) ? `  ${v}` : `  ${enumValueName(v)} @map(${JSON.stringify(v)})`));
  if (naming && name !== e.name) lines.push("", `  @@map("${e.name}")`);
  return `enum ${name} {\n${lines.join("\n")}\n}`;
}

export function toPrisma(
  tables: Table[],
  enums: Enum[],
  dialect: Dialect,
  naming: "prisma" | "keep",
  warnings: Set<string>,
): string {
  const x: Ctx = { dialect, enums, warnings, extraEnums: [] };
  const conv = naming === "prisma";
  const modelName = (t: string) => (conv ? pascal(singular(t)) : IDENT.test(t) ? t : t.replace(/\W/g, "_"));
  const fieldName = (c: string) => (conv ? camel(c) : IDENT.test(c) ? c : c.replace(/\W/g, "_"));
  const byTable = new Map(tables.map((t) => [t.name, t]));

  type Rel = { from: Table; fk: ForeignKey; to: Table; field: string; back: string; name?: string };
  const rels: Rel[] = [];
  const usedNames = new Map<string, Set<string>>(tables.map((t) => [t.name, new Set(t.columns.map((c) => fieldName(c.name)))]));
  const unique = (table: string, base: string) => {
    const used = usedNames.get(table) as Set<string>;
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base}${i}`;
    used.add(n);
    return n;
  };
  for (const t of tables)
    for (const fk of t.foreignKeys) {
      const to = byTable.get(fk.table);
      if (!to) {
        warnings.add(`${t.name} references ${fk.table}, which isn't in the input; that relation is left out.`);
        continue;
      }
      const col = fk.columns[0] as string;
      const target = fieldName(singular(to.name));
      const base =
        fk.columns.length === 1 && /(_id|Id|_uuid)$/.test(col)
          ? fieldName(col.replace(/(_id|Id|_uuid)$/, ""))
          : fk.columns.length === 1
            ? `${fieldName(col)}${pascal(target)}`
            : target;
      rels.push({ from: t, fk, to, field: unique(t.name, base), back: "" });
    }
  for (const r of rels) {
    const siblings = rels.filter((o) => o.from === r.from && o.to === r.to);
    const backBase = conv ? camel(plural(modelName(r.from.name))) : `${modelName(r.from.name)}`;
    const oneToOne =
      r.fk.columns.length === 1
        ? r.from.columns.find((c) => c.name === r.fk.columns[0])?.unique ||
          r.from.uniques.some((u) => u.columns.length === 1 && u.columns[0] === r.fk.columns[0])
        : r.from.uniques.some((u) => u.columns.join() === r.fk.columns.join());
    const needsName = siblings.length > 1 || r.from === r.to;
    if (needsName) r.name = `${modelName(r.from.name)}${pascal(r.field)}`;
    const back = needsName ? `${backBase}${pascal(r.field)}` : oneToOne ? camel(modelName(r.from.name)) : backBase;
    // Self-relation: manager → managerOf (the users this user manages).
    r.back = unique(r.to.name, r.from === r.to ? `${r.field}Of` : back);
    (r as Rel & { oneToOne: boolean }).oneToOne = Boolean(oneToOne);
  }

  const models = tables.map((t) => {
    const lines: string[] = [];
    const pk = t.primaryKey;
    for (const c of t.columns) {
      const p = prismaType(c, t, x);
      const attrs: string[] = [];
      if (pk.length === 1 && pk[0] === c.name) attrs.push("@id");
      const def = prismaDefault(c, p, x);
      if (def) attrs.push(def);
      if (c.unique || t.uniques.some((u) => u.columns.length === 1 && u.columns[0] === c.name && !u.name)) attrs.push("@unique");
      const named = t.uniques.find((u) => u.columns.length === 1 && u.columns[0] === c.name && u.name);
      if (named && !attrs.includes("@unique")) attrs.push(`@unique(map: ${JSON.stringify(named.name)})`);
      const fname = fieldName(c.name);
      if (fname !== c.name) attrs.push(`@map(${JSON.stringify(c.name)})`);
      attrs.push(...p.attrs);
      const optional = !c.notNull && !c.array;
      const type = `${p.type}${c.array ? "[]" : optional ? "?" : ""}`;
      lines.push([fname, type, ...attrs].join(" ") + (c.comment ? ` /// ${c.comment}` : ""));
    }
    for (const r of rels.filter((o) => o.from === t)) {
      const optional = r.fk.columns.some((col) => !t.columns.find((c) => c.name === col)?.notNull);
      const refs = r.fk.refColumns.length ? r.fk.refColumns : r.to.primaryKey;
      const args = [
        r.name ? JSON.stringify(r.name) : "",
        `fields: [${r.fk.columns.map(fieldName).join(", ")}]`,
        `references: [${refs.map(fieldName).join(", ")}]`,
      ];
      if (r.fk.onDelete) args.push(`onDelete: ${r.fk.onDelete}`);
      if (r.fk.onUpdate) args.push(`onUpdate: ${r.fk.onUpdate}`);
      if (r.fk.name) args.push(`map: ${JSON.stringify(r.fk.name)}`);
      lines.push(`${r.field} ${modelName(r.to.name)}${optional ? "?" : ""} @relation(${args.filter(Boolean).join(", ")})`);
      const target = refs.length === 1 ? r.to.columns.find((c) => c.name === refs[0]) : undefined;
      const targetUnique =
        refs.join() === r.to.primaryKey.join() || target?.unique || r.to.uniques.some((u) => u.columns.join() === refs.join());
      if (!targetUnique)
        warnings.add(
          `${t.name}.${r.fk.columns.join(",")} references ${r.to.name}(${refs.join(",")}), which isn't a primary key or unique; Prisma requires one.`,
        );
    }
    for (const r of rels.filter((o) => o.to === t)) {
      const one = (r as Rel & { oneToOne: boolean }).oneToOne;
      lines.push(
        `${r.back} ${modelName(r.from.name)}${one ? "?" : "[]"}${r.name ? ` @relation(${JSON.stringify(r.name)})` : ""}`,
      );
    }
    const block: string[] = [];
    if (pk.length > 1) block.push(`@@id([${pk.map(fieldName).join(", ")}])`);
    for (const u of t.uniques.filter((u) => u.columns.length > 1))
      block.push(`@@unique([${u.columns.map(fieldName).join(", ")}]${u.name ? `, map: ${JSON.stringify(u.name)}` : ""})`);
    for (const i of t.indexes)
      block.push(`@@index([${i.columns.map(fieldName).join(", ")}]${i.name ? `, map: ${JSON.stringify(i.name)}` : ""})`);
    if (!pk.length && !t.uniques.length && !t.columns.some((c) => c.unique)) {
      block.push("@@ignore");
      warnings.add(
        `${t.name} has no primary key or unique column, so Prisma can't use it; it's marked @@ignore (add a primary key).`,
      );
    }
    const mname = modelName(t.name);
    if (mname !== t.name) block.push(`@@map(${JSON.stringify(t.name)})`);
    if (t.schema && t.schema !== "public") block.push(`@@schema(${JSON.stringify(t.schema)})`);
    if (t.checks) warnings.add(`${t.name}: CHECK constraints aren't represented in Prisma; keep them in a migration.`);
    // Align columns like prisma format.
    const rows = lines.map((l) => {
      const m = /^(\S+) (\S+(?:\([^)]*\))?\??(?:\[\])?)(.*)$/.exec(l);
      return m ? [m[1] as string, m[2] as string, (m[3] as string).trim()] : [l, "", ""];
    });
    const w0 = Math.max(...rows.map((r) => r[0]?.length ?? 0));
    const w1 = Math.max(...rows.map((r) => r[1]?.length ?? 0));
    const body = rows.map(([a, b, c]) =>
      `  ${(a as string).padEnd(w0)} ${c ? (b as string).padEnd(w1) : b}${c ? ` ${c}` : ""}`.trimEnd(),
    );
    return `model ${mname} {\n${body.join("\n")}${block.length ? `\n\n${block.map((b) => `  ${b}`).join("\n")}` : ""}\n}`;
  });
  const allEnums = [...enums, ...x.extraEnums];
  return [...models, ...allEnums.map((e) => enumBlock(e, conv))].join("\n\n");
}

// ─────────────────────────────── Drizzle ───────────────────────────────

export function toDrizzle(
  tables: Table[],
  enums: Enum[],
  dialect: Dialect,
  naming: "prisma" | "keep",
  warnings: Set<string>,
): string {
  const core = dialect === "postgresql" ? "pg" : dialect === "mysql" ? "mysql" : "sqlite";
  const imports = new Set<string>([`${core}Table`]);
  let needSql = false;
  const conv = naming === "prisma";
  const key = (c: string) => (conv ? camel(c) : IDENT.test(c) ? c : JSON.stringify(c));
  const tableVar = (t: string) => {
    const v = camel(t);
    return /^\d/.test(v) ? `t${v}` : v;
  };
  const enumVar = (e: string) => `${camel(e)}Enum`;
  const byTable = new Map(tables.map((t) => [t.name, t]));
  const out: string[] = [];

  if (dialect === "postgresql")
    for (const e of enums) {
      imports.add("pgEnum");
      out.push(
        `export const ${enumVar(e.name)} = pgEnum(${JSON.stringify(e.name)}, [${e.values.map((v) => JSON.stringify(v)).join(", ")}]);`,
      );
    }

  const colExpr = (c: Column, t: Table): string => {
    const n = JSON.stringify(c.name);
    const tt = c.type;
    const a = c.args;
    const use = (fn: string, opts?: string) => {
      imports.add(fn);
      return `${fn}(${n}${opts ? `, ${opts}` : ""})`;
    };
    if (dialect === "postgresql") {
      const e = enums.find((x) => x.name === tt);
      if (e) return `${enumVar(e.name)}(${n})`;
      switch (tt) {
        case "smallint":
        case "int2":
          return use("smallint");
        case "int":
        case "integer":
        case "int4":
          return use("integer");
        case "bigint":
        case "int8":
          return use("bigint", `{ mode: "number" }`);
        case "serial":
        case "serial4":
          return use("serial");
        case "smallserial":
          return use("smallserial");
        case "bigserial":
          return use("bigserial", `{ mode: "number" }`);
        case "boolean":
        case "bool":
          return use("boolean");
        case "numeric":
        case "decimal":
          return use("numeric", a.length ? `{ precision: ${a[0]}${a[1] ? `, scale: ${a[1]}` : ""} }` : undefined);
        case "real":
        case "float4":
          return use("real");
        case "double precision":
        case "float8":
        case "float":
          return use("doublePrecision");
        case "text":
        case "citext":
          if (tt === "citext")
            warnings.add(
              "citext has no Drizzle column type; it's declared as text (case-insensitive comparison is lost in TypeScript types only).",
            );
          return use("text");
        case "varchar":
        case "character varying":
          return use("varchar", a.length ? `{ length: ${a[0]} }` : undefined);
        case "char":
        case "character":
          return use("char", a.length ? `{ length: ${a[0]} }` : undefined);
        case "uuid":
          return use("uuid");
        case "json":
          return use("json");
        case "jsonb":
          return use("jsonb");
        case "date":
          return use("date");
        case "time":
        case "time without time zone":
          return use("time", a.length ? `{ precision: ${a[0]} }` : undefined);
        case "timetz":
        case "time with time zone":
          return use("time", `{ withTimezone: true${a.length ? `, precision: ${a[0]}` : ""} }`);
        case "timestamp":
        case "timestamp without time zone":
          return use("timestamp", a.length ? `{ precision: ${a[0]} }` : undefined);
        case "timestamptz":
        case "timestamp with time zone":
          return use("timestamp", `{ withTimezone: true${a.length ? `, precision: ${a[0]}` : ""} }`);
        case "inet":
        case "cidr":
        case "macaddr":
        case "interval":
          return use(tt);
      }
    } else if (dialect === "mysql") {
      const un = c.unsigned ? "unsigned: true" : "";
      switch (tt) {
        case "tinyint":
          return a[0] === "1" ? use("boolean") : use("tinyint", un ? `{ ${un} }` : undefined);
        case "smallint":
        case "mediumint":
        case "int":
        case "integer":
          return use(tt === "integer" ? "int" : tt, un ? `{ ${un} }` : undefined);
        case "bigint":
          return use("bigint", `{ mode: "number"${un ? `, ${un}` : ""} }`);
        case "serial":
          return use("serial");
        case "boolean":
        case "bool":
          return use("boolean");
        case "decimal":
        case "numeric":
          return use("decimal", a.length ? `{ precision: ${a[0]}${a[1] ? `, scale: ${a[1]}` : ""} }` : undefined);
        case "float":
          return use("float");
        case "double":
        case "double precision":
          return use("double");
        case "real":
          return use("real");
        case "varchar":
          return use("varchar", `{ length: ${a[0] ?? 255} }`);
        case "char":
          return use("char", a.length ? `{ length: ${a[0]} }` : undefined);
        case "text":
        case "tinytext":
        case "mediumtext":
        case "longtext":
          return use("text");
        case "json":
          return use("json");
        case "date":
          return use("date");
        case "datetime":
          return use("datetime", a.length ? `{ fsp: ${a[0]} }` : undefined);
        case "timestamp":
          return use("timestamp", a.length ? `{ fsp: ${a[0]} }` : undefined);
        case "time":
          return use("time");
        case "year":
          return use("year");
        case "binary":
        case "varbinary":
          return use(tt, a.length ? `{ length: ${a[0]} }` : undefined);
        case "enum":
          imports.add("mysqlEnum");
          return `mysqlEnum(${n}, [${a.map((v) => JSON.stringify(v)).join(", ")}])`;
      }
    } else {
      if (/int/.test(tt)) return use("integer");
      if (/bool/.test(tt)) return use("integer", `{ mode: "boolean" }`);
      if (/date|time/.test(tt)) return use("text");
      if (/real|floa|doub/.test(tt)) return use("real");
      if (/blob/.test(tt)) return use("blob");
      if (/numeric|decimal/.test(tt)) return use("numeric");
      return use("text");
    }
    warnings.add(
      `${t.name}.${c.name}: type ${tt} has no Drizzle column builder; it's declared as text. Define a customType if you need it.`,
    );
    return use("text");
  };

  for (const t of tables) {
    const cols: string[] = [];
    const extras: string[] = [];
    const singlePk = t.primaryKey.length === 1 ? t.primaryKey[0] : undefined;
    for (const c of t.columns) {
      let e = colExpr(c, t);
      if (c.array && dialect === "postgresql") e += ".array()";
      if (c.notNull && singlePk !== c.name) e += ".notNull()";
      if (singlePk === c.name)
        e +=
          dialect === "sqlite" && (c.autoIncrement || /^integer$/i.test(c.type)) && c.autoIncrement
            ? ".primaryKey({ autoIncrement: true })"
            : ".primaryKey()";
      if (c.autoIncrement && dialect === "postgresql" && !/serial/.test(c.type)) e += ".generatedByDefaultAsIdentity()";
      if (c.autoIncrement && dialect === "mysql" && !/serial/.test(c.type)) e += ".autoincrement()";
      const d = c.default;
      if (d !== undefined && !/^null$/i.test(d) && !/^nextval\(/i.test(d)) {
        const s = strLit(d);
        const n = numLit(s ?? d);
        // defaultNow(): every pg date/time builder, but only timestamp in mysql-core; sqlite stores dates as text.
        const hasDefaultNow =
          dialect === "postgresql" ? /time|date/.test(c.type) : dialect === "mysql" && /^timestamp/.test(c.type);
        if (c.array && (s === "{}" || /^array\[\]$/i.test(unquoteDefault(d)))) e += ".default([])";
        else if (isNow(d) && hasDefaultNow) e += ".defaultNow()";
        else if (isUuidGen(d) && dialect === "postgresql" && c.type === "uuid") e += ".defaultRandom()";
        else if (/^(true|false)$/i.test(unquoteDefault(d))) e += `.default(${unquoteDefault(d).toLowerCase()})`;
        else if (n !== undefined && /numeric|decimal/.test(c.type))
          e += `.default(${JSON.stringify(n)})`; // string-typed in Drizzle
        else if (n !== undefined && !/char|text|json/.test(c.type))
          e += `.default(${/bool|tinyint/.test(c.type) && (c.args[0] === "1" || /bool/.test(c.type)) ? (n === "1" ? "true" : "false") : n})`;
        else if (s !== undefined && !/json/.test(c.type)) e += `.default(${JSON.stringify(s)})`;
        else {
          needSql = true;
          e += `.default(sql\`${unquoteDefault(d).replace(/`/g, "\\`")}\`)`;
        }
      }
      if (c.unique) e += ".unique()";
      const fk = t.foreignKeys.find((f) => f.columns.length === 1 && f.columns[0] === c.name);
      if (fk) {
        const to = byTable.get(fk.table);
        if (!to) warnings.add(`${t.name} references ${fk.table}, which isn't in the input; that reference is left out.`);
        else {
          const ref = fk.refColumns[0] ?? to.primaryKey[0];
          const self = to === t;
          const anyCol = dialect === "postgresql" ? "AnyPgColumn" : dialect === "mysql" ? "AnyMySqlColumn" : "AnySQLiteColumn";
          if (self) imports.add(`type ${anyCol}`);
          const opts = [
            fk.onDelete && `onDelete: "${drizzleAction(fk.onDelete)}"`,
            fk.onUpdate && `onUpdate: "${drizzleAction(fk.onUpdate)}"`,
          ].filter(Boolean);
          e += `.references(()${self ? `: ${anyCol}` : ""} => ${tableVar(to.name)}.${key(ref as string)}${opts.length ? `, { ${opts.join(", ")} }` : ""})`;
        }
      }
      if (c.comment) cols.push(`  /** ${c.comment.replace(/\*\//g, "* /")} */`);
      cols.push(`  ${key(c.name)}: ${e},`);
    }
    if (t.primaryKey.length > 1) {
      imports.add("primaryKey");
      extras.push(`primaryKey({ columns: [${t.primaryKey.map((c) => `t.${key(c)}`).join(", ")}] })`);
    }
    for (const fk of t.foreignKeys.filter((f) => f.columns.length > 1)) {
      const to = byTable.get(fk.table);
      if (!to) continue;
      imports.add("foreignKey");
      const refs = fk.refColumns.length ? fk.refColumns : to.primaryKey;
      const opts = [
        fk.onDelete && `.onDelete("${drizzleAction(fk.onDelete)}")`,
        fk.onUpdate && `.onUpdate("${drizzleAction(fk.onUpdate)}")`,
      ]
        .filter(Boolean)
        .join("");
      extras.push(
        `foreignKey({ columns: [${fk.columns.map((c) => `t.${key(c)}`).join(", ")}], foreignColumns: [${refs.map((c) => `${tableVar(to.name)}.${key(c)}`).join(", ")}]${fk.name ? `, name: ${JSON.stringify(fk.name)}` : ""} })${opts}`,
      );
    }
    for (const u of t.uniques) {
      if (u.columns.length === 1 && !u.name && t.columns.find((c) => c.name === u.columns[0])?.unique) continue;
      imports.add("uniqueIndex");
      extras.push(
        `uniqueIndex(${JSON.stringify(u.name ?? `${t.name}_${u.columns.join("_")}_key`)}).on(${u.columns.map((c) => `t.${key(c)}`).join(", ")})`,
      );
    }
    for (const i of t.indexes) {
      imports.add("index");
      extras.push(
        `index(${JSON.stringify(i.name ?? `${t.name}_${i.columns.join("_")}_idx`)}).on(${i.columns.map((c) => `t.${key(c)}`).join(", ")})`,
      );
    }
    if (t.checks)
      warnings.add(`${t.name}: CHECK constraints aren't converted; add them with check() from drizzle-orm/${core}-core.`);
    const head = `export const ${tableVar(t.name)} = ${core}Table(`;
    if (!extras.length) out.push(`${head}${JSON.stringify(t.name)}, {\n${cols.join("\n")}\n});`);
    else {
      // Prettier-style layout when there's a third argument.
      const inline = `  (t) => [${extras.join(", ")}],`;
      const list = inline.length <= 100 ? inline : `  (t) => [\n${extras.map((x) => `    ${x},`).join("\n")}\n  ],`;
      out.push(`${head}\n  ${JSON.stringify(t.name)},\n  {\n${cols.map((c) => `  ${c}`).join("\n")}\n  },\n${list}\n);`);
    }
  }
  const sorted = [...imports].sort((a, b) => a.replace(/^type /, "").localeCompare(b.replace(/^type /, "")));
  const head = [`import { ${sorted.join(", ")} } from "drizzle-orm/${core}-core";`];
  if (needSql) head.unshift('import { sql } from "drizzle-orm";');
  return `${head.join("\n")}\n\n${out.join("\n\n")}`;
}

const drizzleAction = (a: string) =>
  ({ Cascade: "cascade", Restrict: "restrict", SetNull: "set null", SetDefault: "set default", NoAction: "no action" })[a] ??
  a.toLowerCase();
