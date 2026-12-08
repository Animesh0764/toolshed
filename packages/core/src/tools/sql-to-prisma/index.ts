import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { toDrizzle, toPrisma } from "./convert";
import { parseDdl } from "./ddl";

const SAMPLE = `CREATE TYPE order_status AS ENUM ('pending', 'paid', 'shipped', 'cancelled');

CREATE TABLE users (
  id          BIGSERIAL PRIMARY KEY,
  email       VARCHAR(255) NOT NULL UNIQUE,
  full_name   TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status      order_status NOT NULL DEFAULT 'pending',
  total       NUMERIC(12, 2) NOT NULL,
  metadata    JSONB
);

CREATE INDEX orders_user_id_idx ON orders (user_id);`;

export default defineTool({
  id: "sql-to-prisma",
  name: "SQL to Prisma / Drizzle Schema",
  short: "Convert CREATE TABLE statements to a Prisma schema or Drizzle tables, relations included.",
  category: "backend",
  keywords: [
    "sql to prisma",
    "sql to drizzle",
    "create table to prisma schema",
    "postgres to prisma",
    "mysql to drizzle",
    "ddl to orm schema",
    "convert sql schema to prisma",
  ],
  aliases: ["sql-to-drizzle", "ddl-to-prisma"],
  runtime: "pure",
  input: z.object({
    sql: z.string().default(SAMPLE).describe("CREATE TABLE statements (DDL)").meta({ widget: "code", lang: "sql" }),
    target: z.enum(["prisma", "drizzle"]).default("prisma").describe("Generate"),
    dialect: z.enum(["postgresql", "mysql", "sqlite"]).default("postgresql").describe("Database"),
    naming: z
      .enum(["prisma", "keep"])
      .default("prisma")
      .describe("Names: camelCase models and fields (mapped to the SQL names), or keep SQL names"),
  }),
  output: z.object({
    summary: z.string(),
    output: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "sql",
  async run({ sql, target, dialect, naming }) {
    if (!sql.trim())
      throw new ToolError("empty_input", "Paste CREATE TABLE statements.", {
        hint: "pg_dump --schema-only, mysqldump --no-data or .schema in sqlite3 print them.",
      });
    const { tables, enums, skipped } = parseDdl(sql);
    if (!tables.length)
      throw new ToolError("no_tables", "No CREATE TABLE statements found.", {
        hint: "The input needs at least one CREATE TABLE name ( … ); statement.",
      });
    const warnings = new Set<string>();
    if (enums.length && dialect !== "postgresql") warnings.add("CREATE TYPE … AS ENUM is PostgreSQL syntax; check the dialect.");
    const relevant = skipped.filter(
      (s) => !/^(SET|SELECT|COMMENT|GRANT|REVOKE|BEGIN|COMMIT|DROP|INSERT|USE|LOCK|UNLOCK|PRAGMA)/i.test(s),
    );
    if (relevant.length)
      warnings.add(`Skipped: ${[...new Set(relevant)].slice(0, 5).join("; ")}${relevant.length > 5 ? "; …" : ""}.`);
    const output =
      target === "prisma"
        ? toPrisma(tables, enums, dialect, naming, warnings)
        : toDrizzle(tables, enums, dialect, naming, warnings);
    const rels = tables.reduce((a, t) => a + t.foreignKeys.length, 0);
    return {
      summary: `${tables.length} table${tables.length === 1 ? "" : "s"}${enums.length ? `, ${enums.length} enum${enums.length === 1 ? "" : "s"}` : ""}, ${rels} relation${rels === 1 ? "" : "s"} → ${target === "prisma" ? "Prisma" : "Drizzle"} (${dialect})${warnings.size ? ` · ${warnings.size} note${warnings.size === 1 ? "" : "s"}` : ""}`,
      output: `${output}\n`,
      warnings: [...warnings],
    };
  },
  examples: [
    {
      name: "Postgres → Prisma",
      input: { sql: SAMPLE },
      expect: {
        summary: "2 tables, 1 enum, 1 relation → Prisma (postgresql)",
        output: `model User {
  id        BigInt   @id @default(autoincrement())
  email     String   @unique @db.VarChar(255)
  fullName  String?  @map("full_name")
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  orders    Order[]

  @@map("users")
}

model Order {
  id       String      @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  userId   BigInt      @map("user_id")
  status   OrderStatus @default(pending)
  total    Decimal     @db.Decimal(12, 2)
  metadata Json?
  user     User        @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId], map: "orders_user_id_idx")
  @@map("orders")
}

enum OrderStatus {
  pending
  paid
  shipped
  cancelled

  @@map("order_status")
}
`,
        warnings: [],
      },
    },
    {
      name: "Same schema → Drizzle",
      input: { sql: SAMPLE, target: "drizzle" },
      expect: {
        summary: "2 tables, 1 enum, 1 relation → Drizzle (postgresql)",
        output: `import { bigint, bigserial, index, jsonb, numeric, pgEnum, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export const orderStatusEnum = pgEnum("order_status", ["pending", "paid", "shipped", "cancelled"]);

export const users = pgTable("users", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  fullName: text("full_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: bigint("user_id", { mode: "number" }).notNull().references(() => users.id, { onDelete: "cascade" }),
    status: orderStatusEnum("status").notNull().default("pending"),
    total: numeric("total", { precision: 12, scale: 2 }).notNull(),
    metadata: jsonb("metadata"),
  },
  (t) => [index("orders_user_id_idx").on(t.userId)],
);
`,
        warnings: [],
      },
    },
  ],
  related: ["sql-formatter", "json-to-typescript", "openapi-to-ts", "pg-explain-visualizer"],
  seo: {
    title: "SQL to Prisma and Drizzle - convert CREATE TABLE",
    description:
      "Convert SQL CREATE TABLE statements from PostgreSQL, MySQL or SQLite into a Prisma schema or Drizzle ORM tables, with relations, enums, defaults and indexes.",
    intro:
      "Paste your database's CREATE TABLE statements and get a Prisma schema or Drizzle table definitions, with foreign keys turned into relations. Nothing is uploaded.",
    body: `## When you need this

Adopting Prisma or Drizzle on an existing database usually means introspecting a live connection (\`prisma db pull\`, \`drizzle-kit pull\`). When you only have a schema dump, a migration file or a design doc, or you can't connect from your machine, paste the DDL here instead. Get it with \`pg_dump --schema-only\`, \`mysqldump --no-data\`, or \`.schema\` in the sqlite3 shell.

## What's converted

- **Columns and types**, with native type attributes where the type isn't the default: \`@db.VarChar(255)\`, \`@db.Decimal(12, 2)\`, \`@db.Timestamptz(6)\`, \`@db.Uuid\`, MySQL unsigned and text variants, and \`Unsupported("…")\` for types Prisma doesn't know, the same way introspection does. For Drizzle, the matching \`drizzle-orm/pg-core\`, \`mysql-core\` or \`sqlite-core\` column builders.
- **NOT NULL**, **defaults** (\`now()\`, \`CURRENT_TIMESTAMP\`, \`gen_random_uuid()\`, literals, enum values, other expressions as \`dbgenerated\` or \`sql\`), **serial**, **identity** and **AUTO_INCREMENT** columns.
- **Primary keys**, single and composite; **unique** constraints; **indexes** from \`CREATE INDEX\` and MySQL inline \`KEY\`s, keeping their names.
- **Foreign keys** (inline \`REFERENCES\`, table constraints and \`ALTER TABLE … ADD FOREIGN KEY\`) become Prisma relation fields on both sides, with ON DELETE and ON UPDATE actions, one-to-one detection, named relations when two tables are linked more than once, and self-relations. In Drizzle they become \`.references()\` or \`foreignKey()\`.
- **Enums**: PostgreSQL \`CREATE TYPE … AS ENUM\` and MySQL \`ENUM(...)\` columns.

With the default naming, models are singular PascalCase and fields camelCase, mapped to the SQL names with \`@map\` and \`@@map\`, so the database doesn't change. Choose "keep" to use the SQL names as they are.

## Checked against the real tools

The test suite validates generated Prisma schemas with Prisma's own schema engine and type-checks generated Drizzle code against drizzle-orm, so the output works as pasted. CHECK constraints, triggers, views and functions aren't converted; the notes list what was skipped.`,
    faq: [
      {
        q: "How do I convert a PostgreSQL schema to Prisma without a database connection?",
        a: "Dump it with pg_dump --schema-only, paste the CREATE TABLE statements here, and copy the generated models into schema.prisma.",
      },
      {
        q: "Does it create Prisma relations from foreign keys?",
        a: "Yes. Each foreign key becomes a relation field with @relation(fields, references) and the matching back-relation on the other model, including onDelete actions.",
      },
      {
        q: "Can it generate Drizzle ORM tables for MySQL or SQLite?",
        a: "Yes. Choose Drizzle and the dialect; it uses mysqlTable or sqliteTable with the matching column builders.",
      },
    ],
  },
  since: "2026-12-05",
});
