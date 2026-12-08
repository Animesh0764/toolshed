import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import {
  cliCommand,
  DEFAULT_PORT,
  HINT,
  parseDsn,
  toDotnet,
  toJdbc,
  toKeywordValue,
  toPdo,
  toPgEnv,
  toSqlalchemy,
  toUrl,
} from "../../lib/dsn";

/** libpq connection parameters (postgresql.org/docs/current/libpq-connect.html#LIBPQ-PARAMKEYWORDS). */
const KNOWN: Record<string, string> = {
  hostaddr: "Numeric IP address to connect to, skipping DNS lookup of host",
  sslmode: "TLS mode",
  connect_timeout: "Seconds to wait for the connection (0 waits forever)",
  application_name: "Shown in pg_stat_activity and server logs",
  options: "Server settings sent at startup, such as -c search_path=app",
  target_session_attrs: "Which server in a multi-host list to accept",
  load_balance_hosts: "disable tries hosts in order; random picks one at random (PostgreSQL 16+)",
  sslrootcert: "CA certificate file used to verify the server (or system to use the OS store)",
  sslcert: "Client certificate file",
  sslkey: "Client private key file",
  sslnegotiation: "postgres (default) or direct TLS without the SSLRequest step (PostgreSQL 17+)",
  channel_binding: "SCRAM channel binding: prefer, require or disable",
  gssencmode: "GSSAPI encryption: disable, prefer or require",
  client_encoding: "Client character set, such as UTF8",
  keepalives: "Use TCP keepalives (1) or not (0)",
  keepalives_idle: "Seconds of inactivity before a keepalive",
  tcp_user_timeout: "Milliseconds transmitted data may stay unacknowledged",
  passfile: "Password file to read instead of ~/.pgpass",
  service: "Service name from pg_service.conf",
  replication: "Open a replication connection",
  krbsrvname: "Kerberos service name",
  require_auth: "Authentication methods the client accepts (PostgreSQL 16+)",
};

const SSLMODES: Record<string, string> = {
  disable: "no TLS",
  allow: "plain first, TLS only if the server insists",
  prefer: "TLS if the server offers it, without checking the certificate (the default)",
  require: "TLS required, but the server's certificate isn't verified",
  "verify-ca": "TLS with the certificate checked against a trusted CA",
  "verify-full": "TLS with the CA and the host name checked: the only mode that stops impersonation",
};

/** Parameters ORMs add to the URL that libpq (psql, pg_dump, psycopg) rejects. */
const NOT_LIBPQ: Record<string, string> = {
  schema: "Prisma reads schema=; libpq tools (psql, pg_dump) reject it. Use options=-c search_path=… for them.",
  pgbouncer: "Prisma's pgbouncer=true flag; libpq tools reject it.",
  connection_limit: "Prisma's pool size; libpq tools reject it.",
  pool_timeout: "Prisma's pool timeout; libpq tools reject it.",
  sslaccept: "Prisma's sslaccept=; libpq tools reject it. Use sslmode instead.",
  ssl: "node-postgres reads ssl=true; libpq tools reject it. Use sslmode=require (or verify-full).",
};

export default defineTool({
  id: "pg-conn-string-parser",
  name: "Postgres Connection String Parser",
  short: "Parse a PostgreSQL URL or key=value string; get JDBC, env vars, psql and more.",
  category: "backend",
  keywords: [
    "postgres connection string",
    "postgresql url format",
    "database_url parser",
    "libpq connection string",
    "jdbc postgresql url",
    "sslmode",
    "pgpassword",
    "supabase connection string",
  ],
  aliases: ["pg-url", "postgres-url"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    connection: z
      .string()
      .describe("PostgreSQL connection URL, key=value string, JDBC URL or PDO DSN")
      .meta({ widget: "text", placeholder: "postgresql://app:s3cret@db.example.com:5432/orders?sslmode=require" }),
    showPassword: z.boolean().default(false).describe("Show the password in the outputs (masked by default)"),
  }),
  output: z.object({
    summary: z.string(),
    parts: z.array(z.object({ part: z.string(), value: z.string(), meaning: z.string() })),
    formats: z.array(z.object({ format: z.string(), value: z.string() })),
    warnings: z.array(z.string()),
  }),
  primary: "connection",
  run({ connection, showPassword }) {
    if (!connection.trim()) throw new ToolError("empty_input", "Paste a connection string.", { hint: HINT });
    const d = parseDsn(connection);
    if (d.engine !== "postgres")
      throw new ToolError("wrong_engine", `That's a ${d.engine} connection string.`, {
        hint: "Use the connection string converter for MySQL, Redis and MongoDB.",
      });
    const pw = d.password && !showPassword ? "****" : d.password;
    const warnings = [...d.warnings];
    const parts: { part: string; value: string; meaning: string }[] = [];
    if (d.socket)
      parts.push({ part: "host", value: d.socket, meaning: "Unix-domain socket directory (local connection, no TCP)" });
    for (const [i, h] of d.hosts.entries())
      parts.push({
        part: d.hosts.length > 1 ? `host ${i + 1}` : "host",
        value: `${h.host}:${h.port ?? DEFAULT_PORT.postgres}`,
        meaning: h.port ? "" : "port not given; 5432 is the default",
      });
    parts.push({
      part: "database",
      value: d.database || d.user,
      meaning: d.database ? "" : "not given; defaults to the user name",
    });
    if (d.user) parts.push({ part: "user", value: d.user, meaning: "" });
    parts.push({
      part: "password",
      value: d.password ? pw : "",
      meaning: d.password ? "" : "none: read from PGPASSWORD or ~/.pgpass",
    });
    const ssl = d.params.find(([k]) => k === "sslmode")?.[1];
    for (const [k, v] of d.params) {
      const meaning =
        k === "sslmode"
          ? SSLMODES[v]
            ? `${v}: ${SSLMODES[v]}`
            : "unknown sslmode"
          : (KNOWN[k] ?? NOT_LIBPQ[k] ?? "not a libpq parameter");
      parts.push({ part: k, value: v, meaning });
      if (NOT_LIBPQ[k]) warnings.push(NOT_LIBPQ[k] as string);
      else if (!KNOWN[k] && k !== "sslmode")
        warnings.push(`"${k}" isn't a libpq parameter; psql and libpq-based drivers will refuse the connection.`);
    }
    if (ssl && !SSLMODES[ssl])
      warnings.push(`sslmode=${ssl} isn't valid; use disable, allow, prefer, require, verify-ca or verify-full.`);
    const remote = d.hosts.some((h) => !/^(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)$/.test(h.host));
    if (remote && (!ssl || ssl === "prefer" || ssl === "allow" || ssl === "disable"))
      warnings.push(
        `No TLS is enforced for a remote host (sslmode=${ssl ?? "prefer, the default"}). Use sslmode=verify-full with the provider's CA certificate, or at least sslmode=require.`,
      );
    if (d.hosts.some((h) => h.port === "6543" || /pooler|pgbouncer/i.test(h.host)))
      warnings.push(
        "This looks like a connection pooler (PgBouncer, Supabase or Neon pooled endpoint). In transaction mode, session state and named prepared statements don't persist between transactions; use the direct connection for migrations.",
      );
    if (d.hosts.length > 1 && !d.params.some(([k]) => k === "target_session_attrs"))
      warnings.push(
        "Several hosts are listed; libpq tries them in order. Add target_session_attrs=read-write to always reach the primary.",
      );

    const formats = [
      { format: "URL (libpq, psql, node-postgres, Prisma)", value: toUrl(d, pw) },
      { format: "key=value (libpq)", value: toKeywordValue(d, pw) },
      { format: "Environment variables (libpq)", value: toPgEnv(d, pw) },
      { format: "JDBC (pgjdbc)", value: toJdbc(d, pw) },
      { format: ".NET (Npgsql)", value: toDotnet(d, pw) },
      { format: "SQLAlchemy (psycopg 3)", value: toSqlalchemy(d, pw) },
      { format: "PHP PDO DSN (user and password passed separately)", value: toPdo(d) },
      { format: "psql", value: cliCommand(d, pw) },
    ];
    const where = d.socket
      ? `socket ${d.socket}`
      : d.hosts.map((h) => `${h.host}:${h.port ?? "5432"}`).join(", ") || "localhost:5432";
    return {
      summary: `${d.user || "(current user)"}@${where}/${d.database || d.user || "(default)"} · sslmode=${ssl ?? "prefer (default)"} · read as ${d.source}`,
      parts,
      formats,
      warnings,
    };
  },
  examples: [
    {
      name: "URL with sslmode",
      input: { connection: "postgresql://app:s3cret@db.example.com:5432/orders?sslmode=verify-full&application_name=api" },
      expect: {
        summary: "app@db.example.com:5432/orders · sslmode=verify-full · read as URL",
        parts: [
          { part: "host", value: "db.example.com:5432", meaning: "" },
          { part: "database", value: "orders", meaning: "" },
          { part: "user", value: "app", meaning: "" },
          { part: "password", value: "****", meaning: "" },
          {
            part: "sslmode",
            value: "verify-full",
            meaning: "verify-full: TLS with the CA and the host name checked: the only mode that stops impersonation",
          },
          { part: "application_name", value: "api", meaning: "Shown in pg_stat_activity and server logs" },
        ],
        formats: [
          {
            format: "URL (libpq, psql, node-postgres, Prisma)",
            value: "postgresql://app:****@db.example.com:5432/orders?sslmode=verify-full&application_name=api",
          },
          {
            format: "key=value (libpq)",
            value: "host=db.example.com port=5432 dbname=orders user=app password=**** sslmode=verify-full application_name=api",
          },
          {
            format: "Environment variables (libpq)",
            value:
              "PGHOST=db.example.com\nPGPORT=5432\nPGDATABASE=orders\nPGUSER=app\nPGPASSWORD='****'\nPGSSLMODE=verify-full\nPGAPPNAME=api",
          },
          {
            format: "JDBC (pgjdbc)",
            value: "jdbc:postgresql://db.example.com:5432/orders?user=app&password=****&sslmode=verify-full&application_name=api",
          },
          {
            format: ".NET (Npgsql)",
            value: "Host=db.example.com;Port=5432;Database=orders;Username=app;Password=****;SSL Mode=VerifyFull",
          },
          {
            format: "SQLAlchemy (psycopg 3)",
            value: "postgresql+psycopg://app:****@db.example.com:5432/orders?sslmode=verify-full&application_name=api",
          },
          {
            format: "PHP PDO DSN (user and password passed separately)",
            value: "pgsql:host=db.example.com;port=5432;dbname=orders;sslmode=verify-full",
          },
          {
            format: "psql",
            value: "psql 'postgresql://app:****@db.example.com:5432/orders?sslmode=verify-full&application_name=api'",
          },
        ],
        warnings: [],
      },
    },
    {
      name: "key=value string",
      input: { connection: "host=localhost port=5433 dbname='my app' user=postgres" },
      expect: (o: unknown) =>
        (o as { formats: { value: string }[] }).formats[0]?.value === "postgresql://postgres@localhost:5433/my%20app",
    },
    {
      name: "Prisma URL with a pooler",
      input: {
        connection:
          "postgresql://postgres.abc:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&schema=public",
      },
      expect: (o: unknown) => (o as { warnings: string[] }).warnings.some((w) => w.includes("pooler")),
    },
  ],
  related: ["dsn-converter", "env-converter", "pg-explain-visualizer", "sql-formatter"],
  seo: {
    title: "Postgres Connection String Parser - URL, JDBC, env vars",
    description:
      "Parse a PostgreSQL connection URL or key=value string, check sslmode and parameters, and convert it to JDBC, PG env vars, Npgsql, SQLAlchemy and psql. Local.",
    intro:
      "Paste a DATABASE_URL or libpq connection string to see every part explained, spot TLS and parameter problems, and copy the same connection for JDBC, .NET, SQLAlchemy, PHP, environment variables or psql. Nothing is sent anywhere, and the password is masked unless you show it.",
    body: `## The two PostgreSQL connection string formats

libpq, the C library behind psql and most PostgreSQL drivers, accepts two equivalent forms:

- **URL**: \`postgresql://user:password@host:5432/dbname?sslmode=require\`. Special characters in the user name and password (@ : / ? # and spaces) must be percent-encoded, which is the most common reason a pasted URL fails.
- **key=value**: \`host=localhost port=5432 dbname=app user=app password='p w'\`, with single quotes around values containing spaces.

Both can list several hosts (\`host1:5432,host2:5432\`) for failover, and a host starting with / is a Unix socket directory. The tool reads either form, plus JDBC URLs and PHP PDO DSNs, and writes the connection back out in eight formats.

## sslmode, the setting that matters most

The default, \`prefer\`, uses TLS when the server offers it but never verifies the certificate, so it protects against eavesdropping only by luck. \`require\` always encrypts but still accepts any certificate. Only \`verify-full\` checks both the certificate authority and the host name, which is what stops a man-in-the-middle. Managed providers (RDS, Cloud SQL, Azure, Supabase, Neon) publish CA certificates for exactly this; point \`sslrootcert\` at the file, or use \`sslrootcert=system\` on PostgreSQL 16 clients. The tool warns when a remote host has no enforced TLS.

## Parameters ORMs add

Prisma reads \`schema\`, \`pgbouncer\`, \`connection_limit\` and \`sslaccept\` from the URL, and node-postgres reads \`ssl=true\`. libpq doesn't know them, so the same DATABASE_URL that works in your app fails in psql or pg_dump with "invalid URI query parameter". The tool flags each one and explains the libpq equivalent.

## Poolers

Connection poolers such as PgBouncer, Supabase's pooler on port 6543 and Neon's -pooler endpoints often run in transaction mode, where session settings and named prepared statements don't survive between transactions. Run migrations over the direct connection.

## Environment variables

libpq also reads PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD, PGSSLMODE and friends, which keeps passwords out of command lines and shell history. The env output is ready to paste into a .env file or export.

## Privacy

Connection strings contain credentials. Parsing happens in your browser, the page makes no network requests, the password is masked in every output unless you choose to show it, and share links are disabled.`,
    faq: [
      {
        q: "What is the PostgreSQL connection URL format?",
        a: "postgresql://user:password@host:port/database?param=value. postgres:// works too. The port defaults to 5432 and the database to the user name; percent-encode special characters in the user name and password.",
      },
      {
        q: "Which sslmode should I use?",
        a: "verify-full for anything over a network: it encrypts and checks the server's certificate and host name. require encrypts without checking the certificate; the default, prefer, may not encrypt at all.",
      },
      {
        q: "How do I convert a Postgres URL to a JDBC URL?",
        a: "Move the credentials into parameters: jdbc:postgresql://host:5432/db?user=app&password=secret&sslmode=require. Paste the URL here to get it converted, with parameters carried over.",
      },
    ],
  },
  since: "2026-12-08",
});
