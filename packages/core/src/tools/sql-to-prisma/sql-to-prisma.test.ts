import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { typecheck } from "../../test-utils/typecheck";
import tool from "./index";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
type Out = { output: string; warnings: string[]; summary: string };
const run = (sql: string, extra: Record<string, unknown> = {}) => runTool(tool, { sql, ...extra }, createFixedContext());
const out = async (sql: string, extra: Record<string, unknown> = {}) => {
  const r = await run(sql, extra);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

/** Validate with Prisma's own schema engine (the same one `prisma validate` uses). */
function prismaErrors(models: string, provider: string): string | undefined {
  const wasm = require("@prisma/prisma-schema-wasm") as { validate: (p: string) => void };
  try {
    wasm.validate(
      JSON.stringify({
        prismaSchema: [["schema.prisma", `datasource db {\n  provider = "${provider}"\n}\n\n${models}`]],
        noColor: true,
      }),
    );
    return undefined;
  } catch (e) {
    return String(e).slice(0, 1500);
  }
}

const PG = `
CREATE TYPE "role" AS ENUM ('admin', 'member', 'read-only');
CREATE TABLE public.organizations (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug citext NOT NULL,
  name character varying(120) NOT NULL,
  settings json DEFAULT '{}'::json,
  CONSTRAINT organizations_slug_key UNIQUE (slug)
);
CREATE TABLE "users" (
  "id" uuid DEFAULT uuid_generate_v4() NOT NULL,
  org_id integer REFERENCES organizations ON DELETE SET NULL,
  manager_id uuid,
  role "role" DEFAULT 'member'::"role" NOT NULL,
  tags text[] NOT NULL DEFAULT '{}',
  score double precision DEFAULT 0,
  active boolean DEFAULT true NOT NULL,
  born date,
  seen_at timestamp(3) without time zone,
  search tsvector,
  CONSTRAINT users_pkey PRIMARY KEY (id),
  CHECK (score >= 0)
);
ALTER TABLE ONLY users ADD CONSTRAINT users_manager_fk FOREIGN KEY (manager_id) REFERENCES users(id);
CREATE TABLE memberships (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  invited_by uuid REFERENCES users(id),
  joined_at timestamptz DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, org_id)
);
CREATE UNIQUE INDEX memberships_org_user ON memberships USING btree (org_id, user_id);
CREATE TABLE audit_log (at timestamptz, message text);
`;

const MYSQL = `
CREATE TABLE \`customers\` (
  \`id\` int unsigned NOT NULL AUTO_INCREMENT,
  \`email\` varchar(191) NOT NULL,
  \`tier\` enum('free','pro','enterprise') NOT NULL DEFAULT 'free',
  \`is_verified\` tinyint(1) NOT NULL DEFAULT '0',
  \`notes\` longtext,
  \`balance\` decimal(10,2) DEFAULT '0.00',
  \`created_at\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\` timestamp NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`customers_email_unique\` (\`email\`),
  KEY \`customers_tier_idx\` (\`tier\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE \`invoices\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT PRIMARY KEY,
  \`customer_id\` int unsigned NOT NULL,
  \`amount\` decimal(12,2) NOT NULL,
  \`key\` varchar(40),
  CONSTRAINT \`invoices_customer_fk\` FOREIGN KEY (\`customer_id\`) REFERENCES \`customers\` (\`id\`) ON DELETE RESTRICT ON UPDATE CASCADE
);
`;

const SQLITE = `
CREATE TABLE authors (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, bio TEXT);
CREATE TABLE books (
  id INTEGER PRIMARY KEY,
  author_id INTEGER NOT NULL,
  co_author_id INTEGER,
  title TEXT NOT NULL DEFAULT 'Untitled',
  price REAL,
  published BOOLEAN DEFAULT 0,
  cover BLOB,
  FOREIGN KEY (author_id) REFERENCES authors(id) ON DELETE CASCADE,
  FOREIGN KEY (co_author_id) REFERENCES authors(id)
);
CREATE INDEX books_title ON books (title);
`;

const CASES: [string, string, string][] = [
  ["postgresql", PG, "postgresql"],
  ["mysql", MYSQL, "mysql"],
  ["sqlite", SQLITE, "sqlite"],
];

describe("sql-to-prisma", () => {
  it("rejects empty input, no tables, and syntax errors with hints", async () => {
    for (const bad of ["", "SELECT 1;", "CREATE TABLE t (a int", "CREATE TABLE t (a text DEFAULT 'x)"]) {
      const r = await run(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  for (const [dialect, sql, provider] of CASES)
    for (const naming of ["prisma", "keep"]) {
      it(`${dialect} → Prisma (${naming}) is accepted by Prisma's schema engine`, async () => {
        const o = await out(sql, { dialect, naming });
        expect(prismaErrors(o.output, provider), o.output).toBeUndefined();
      });
      it(`${dialect} → Drizzle (${naming}) type-checks against drizzle-orm`, async () => {
        const o = await out(sql, { dialect, naming, target: "drizzle" });
        expect(typecheck(o.output, here), o.output).toEqual([]);
      });
    }

  const line = (o: Out, field: string) =>
    o.output
      .split("\n")
      .find((l) => l.trim().startsWith(`${field} `))
      ?.trim()
      .replace(/\s+/g, " ");

  it("postgres details: identity, arrays, self-relation, composite key, named relations, unsupported types", async () => {
    const o = await out(PG);
    expect(line(o, "id")).toBe("id Int @id @default(autoincrement())");
    expect(line(o, "tags")).toBe("tags String[] @default([])");
    expect(line(o, "manager")).toBe(
      'manager User? @relation("UserManager", fields: [managerId], references: [id], map: "users_manager_fk")',
    );
    expect(line(o, "managerOf")).toBe('managerOf User[] @relation("UserManager")');
    expect(line(o, "invitedByUser")).toBe(
      'invitedByUser User? @relation("MembershipInvitedByUser", fields: [invitedBy], references: [id])',
    );
    expect(line(o, "seenAt")).toBe('seenAt DateTime? @map("seen_at")');
    expect(line(o, "search")).toBe('search Unsupported("tsvector")?');
    expect(o.output).toContain("@@id([userId, orgId])");
    expect(o.output).toContain('@@unique([orgId, userId], map: "memberships_org_user")');
    expect(o.output).toContain('read_only @map("read-only")');
    expect(o.output).toContain("model AuditLog {");
    const w = o.warnings.join("\n");
    expect(w).toMatch(/audit_log has no primary key/);
    expect(w).toMatch(/CHECK constraints/);
    expect(w).toMatch(/tsvector/);
  });

  it("mysql details: unsigned, tinyint(1), enum column, inline keys, a column named key", async () => {
    const o = await out(MYSQL, { dialect: "mysql" });
    expect(line(o, "id")).toBe("id Int @id @default(autoincrement()) @db.UnsignedInt");
    expect(line(o, "isVerified")).toBe('isVerified Boolean @default(false) @map("is_verified")');
    expect(line(o, "tier")).toBe("tier CustomerTier @default(free)");
    expect(line(o, "key")).toBe("key String? @db.VarChar(40)");
    expect(line(o, "updatedAt")).toBe('updatedAt DateTime? @map("updated_at") @db.Timestamp(0)');
    expect(o.output).toContain('@@index([tier], map: "customers_tier_idx")');
    expect(o.output).toContain("enum CustomerTier {");
  });

  it("sqlite details: two relations to the same table get names", async () => {
    const o = await out(SQLITE, { dialect: "sqlite" });
    expect(line(o, "author")).toBe(
      'author Author @relation("BookAuthor", fields: [authorId], references: [id], onDelete: Cascade)',
    );
    expect(line(o, "booksCoAuthor")).toBe('booksCoAuthor Book[] @relation("BookCoAuthor")');
  });

  it("drizzle details", async () => {
    const pg = await out(PG, { target: "drizzle" });
    expect(pg.output).toContain('managerId: uuid("manager_id").references((): AnyPgColumn => users.id),');
    expect(pg.output).toContain('tags: text("tags").array().notNull().default([]),');
    expect(pg.output).toContain('id: integer("id").primaryKey().generatedByDefaultAsIdentity(),');
    expect(pg.output).toContain("primaryKey({ columns: [t.userId, t.orgId] }),");
    const my = await out(MYSQL, { target: "drizzle", dialect: "mysql" });
    expect(my.output).toContain('tier: mysqlEnum("tier", ["free", "pro", "enterprise"]).notNull().default("free"),');
    expect(my.output).toContain('isVerified: boolean("is_verified").notNull().default(false),');
    expect(my.output).toContain('balance: decimal("balance", { precision: 10, scale: 2 }).default("0.00"),');
    const lite = await out(SQLITE, { target: "drizzle", dialect: "sqlite" });
    expect(lite.output).toContain('id: integer("id").primaryKey({ autoIncrement: true }),');
  });
});
