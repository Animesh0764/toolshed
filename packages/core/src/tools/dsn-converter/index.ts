import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import {
  cliCommand,
  DEFAULT_PORT,
  type Dsn,
  HINT,
  parseDsn,
  toDotnet,
  toGoMysql,
  toJdbc,
  toKeywordValue,
  toPdo,
  toPgEnv,
  toSqlalchemy,
  toUrl,
} from "../../lib/dsn";

const ENGINE_NAMES = { postgres: "PostgreSQL", mysql: "MySQL / MariaDB", redis: "Redis", mongodb: "MongoDB" } as const;

function formatsFor(d: Dsn, pw: string): { format: string; value: string }[] {
  switch (d.engine) {
    case "postgres":
      return [
        { format: "URL", value: toUrl(d, pw) },
        { format: "libpq key=value", value: toKeywordValue(d, pw) },
        { format: "JDBC", value: toJdbc(d, pw) },
        { format: ".NET (Npgsql)", value: toDotnet(d, pw) },
        { format: "SQLAlchemy (psycopg 3)", value: toSqlalchemy(d, pw) },
        { format: "PHP PDO DSN", value: toPdo(d) },
        { format: "Environment variables", value: toPgEnv(d, pw) },
        { format: "CLI", value: cliCommand(d, pw) },
      ];
    case "mysql":
      return [
        { format: "URL", value: toUrl(d, pw) },
        { format: "Go (go-sql-driver/mysql)", value: toGoMysql(d, pw) },
        { format: "JDBC (Connector/J)", value: toJdbc(d, pw) },
        { format: ".NET (MySqlConnector)", value: toDotnet(d, pw) },
        { format: "SQLAlchemy (PyMySQL)", value: toSqlalchemy(d, pw) },
        { format: "PHP PDO DSN", value: toPdo(d) },
        { format: "CLI", value: cliCommand(d, pw) },
      ];
    case "redis":
      return [
        { format: "URL", value: toUrl(d, pw) },
        { format: "CLI", value: cliCommand(d, pw) },
      ];
    case "mongodb":
      return [
        { format: "URL", value: toUrl(d, pw) },
        { format: "CLI", value: cliCommand(d, pw) },
      ];
  }
}

export default defineTool({
  id: "dsn-converter",
  name: "Connection String Converter",
  short: "Convert MySQL, Postgres, Redis and MongoDB connection strings between driver formats.",
  category: "backend",
  keywords: [
    "connection string converter",
    "mysql dsn",
    "go mysql dsn",
    "jdbc url converter",
    "database url parser",
    "redis url format",
    "mongodb connection string",
    "pdo dsn",
  ],
  aliases: ["dsn", "database-url"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    connection: z
      .string()
      .describe("Connection string: URL, Go MySQL DSN, JDBC URL, PDO DSN or libpq key=value")
      .meta({ widget: "text", placeholder: "app:s3cret@tcp(db.internal:3306)/shop?parseTime=true" }),
    showPassword: z.boolean().default(false).describe("Show the password in the outputs (masked by default)"),
  }),
  output: z.object({
    summary: z.string(),
    engine: z.string(),
    readAs: z.string(),
    user: z.string(),
    hosts: z.array(z.string()),
    database: z.string(),
    params: z.array(z.object({ name: z.string(), value: z.string() })),
    formats: z.array(z.object({ format: z.string(), value: z.string() })),
    warnings: z.array(z.string()),
  }),
  primary: "connection",
  run({ connection, showPassword }) {
    if (!connection.trim()) throw new ToolError("empty_input", "Paste a connection string.", { hint: HINT });
    const d = parseDsn(connection);
    const pw = d.password && !showPassword ? "****" : d.password;
    const warnings = [...d.warnings];
    if (d.engine === "mongodb") {
      if (d.srv && d.hosts.some((h) => h.port))
        warnings.push("mongodb+srv:// URLs can't include a port; the port comes from the DNS SRV record.");
      if (d.srv && d.hosts.length > 1) warnings.push("mongodb+srv:// takes exactly one host name.");
      if (d.srv) warnings.push("mongodb+srv:// turns TLS on by default and reads replica set options from a DNS TXT record.");
      if (d.user && !d.params.some(([k]) => k === "authSource") && d.database && d.database !== "admin")
        warnings.push(
          `Users are authenticated against the database in the path (${d.database}) unless authSource is set. Atlas users usually live in admin: add authSource=admin if login fails.`,
        );
    }
    if (d.engine === "redis" && !d.tls && d.hosts.some((h) => !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(h.host)))
      warnings.push("redis:// is unencrypted. Managed Redis (ElastiCache with TLS, Upstash, Redis Cloud) needs rediss://.");
    if (d.engine === "mysql") {
      if (d.source === "Go MySQL DSN" && !d.params.some(([k]) => k === "parseTime"))
        warnings.push("go-sql-driver returns DATE and DATETIME as []byte unless parseTime=true is set.");
      warnings.push(
        "MySQL drivers name TLS and charset options differently (tls=, sslMode=, ssl-mode=, charset=); check parameters carried over to another driver.",
      );
    }
    const formats = formatsFor(d, pw);
    const hosts = d.socket
      ? [`unix socket ${d.socket}`]
      : d.hosts.map((h) => `${h.host}:${h.port ?? (d.srv ? "SRV" : DEFAULT_PORT[d.engine])}`);
    return {
      summary: `${ENGINE_NAMES[d.engine]} · ${d.user || "no user"}@${hosts.join(", ") || "localhost"}${d.database ? `/${d.database}` : ""} · read as ${d.source}`,
      engine: ENGINE_NAMES[d.engine],
      readAs: d.source,
      user: d.user,
      hosts,
      database: d.database,
      params: d.params.map(([name, value]) => ({ name, value })),
      formats,
      warnings,
    };
  },
  examples: [
    {
      name: "Go MySQL DSN",
      input: { connection: "app:s3cret@tcp(db.internal:3306)/shop?parseTime=true&loc=UTC" },
      expect: {
        summary: "MySQL / MariaDB · app@db.internal:3306/shop · read as Go MySQL DSN",
        engine: "MySQL / MariaDB",
        readAs: "Go MySQL DSN",
        user: "app",
        hosts: ["db.internal:3306"],
        database: "shop",
        params: [
          { name: "parseTime", value: "true" },
          { name: "loc", value: "UTC" },
        ],
        formats: [
          { format: "URL", value: "mysql://app:****@db.internal:3306/shop?parseTime=true&loc=UTC" },
          { format: "Go (go-sql-driver/mysql)", value: "app:****@tcp(db.internal:3306)/shop?parseTime=true&loc=UTC" },
          {
            format: "JDBC (Connector/J)",
            value: "jdbc:mysql://db.internal:3306/shop?user=app&password=****&parseTime=true&loc=UTC",
          },
          { format: ".NET (MySqlConnector)", value: "Server=db.internal;Port=3306;Database=shop;Uid=app;Pwd=****" },
          { format: "SQLAlchemy (PyMySQL)", value: "mysql+pymysql://app:****@db.internal:3306/shop?parseTime=true&loc=UTC" },
          { format: "PHP PDO DSN", value: "mysql:host=db.internal;port=3306;dbname=shop" },
          { format: "CLI", value: "mysql -h db.internal -P 3306 -u app -p shop" },
        ],
        warnings: [
          "MySQL drivers name TLS and charset options differently (tls=, sslMode=, ssl-mode=, charset=); check parameters carried over to another driver.",
        ],
      },
    },
    {
      name: "Redis over TLS",
      input: { connection: "rediss://default:pw@cache.example.com:6380/2" },
      expect: (o: unknown) =>
        (o as { formats: { value: string }[] }).formats[1]?.value ===
        "redis-cli -h cache.example.com -p 6380 --user default -a '****' -n 2 --tls",
    },
    {
      name: "MongoDB Atlas SRV",
      input: { connection: "mongodb+srv://asha:pw@cluster0.ab12c.mongodb.net/shop?retryWrites=true&w=majority" },
      expect: (o: unknown) => (o as { warnings: string[] }).warnings.some((w) => w.includes("authSource")),
    },
  ],
  related: ["pg-conn-string-parser", "env-converter", "url-encoder", "docker-run-to-compose"],
  seo: {
    title: "Connection String Converter - MySQL, Postgres, Redis, Mongo",
    description:
      "Convert database connection strings between URL, Go MySQL DSN, JDBC, PDO, .NET, SQLAlchemy and CLI formats for MySQL, PostgreSQL, Redis and MongoDB, locally.",
    intro:
      "Paste a connection string in any common format to see its parts and get the same connection for other drivers and tools: a URL, Go DSN, JDBC URL, .NET connection string, SQLAlchemy URL, PDO DSN or a CLI command. Passwords are masked unless you show them, and nothing leaves your browser.",
    body: `## Why connection strings differ

Each language's database driver invented its own syntax, so the same MySQL database is written four different ways:

| Driver | Format |
| --- | --- |
| Node, Prisma, Rails, most URLs | \`mysql://app:secret@db:3306/shop\` |
| Go (go-sql-driver/mysql) | \`app:secret@tcp(db:3306)/shop?parseTime=true\` |
| Java (Connector/J) | \`jdbc:mysql://db:3306/shop?user=app&password=secret\` |
| PHP PDO | \`mysql:host=db;port=3306;dbname=shop\` plus user and password arguments |
| .NET | \`Server=db;Port=3306;Database=shop;Uid=app;Pwd=secret\` |

The converter reads any of these (and PostgreSQL's key=value form), works out the engine, and writes all the others.

## Engines and formats

- **MySQL and MariaDB**: URL, Go DSN, JDBC, MySqlConnector for .NET, SQLAlchemy with PyMySQL, PDO DSN and the mysql command.
- **PostgreSQL**: URL, libpq key=value, JDBC, Npgsql, SQLAlchemy with psycopg 3, PDO DSN, environment variables and psql. For a detailed look at sslmode and libpq parameters, use the Postgres connection string parser.
- **Redis**: redis:// and rediss:// (TLS) URLs, the database number from the path, and the matching redis-cli command.
- **MongoDB**: mongodb:// with several hosts and mongodb+srv:// (Atlas), with the mongosh command.

## Things that break when you switch formats

- **Special characters in passwords.** URLs need @ : / ? # and spaces percent-encoded; Go DSNs and .NET strings don't. The converter decodes and re-encodes correctly for each target, and warns when the input URL has unencoded characters.
- **Driver-specific parameters.** Go's \`parseTime\` and \`loc\`, JDBC's \`sslMode\` and the mysql CLI's \`--ssl-mode\` mean similar things under different names. Parameters are carried over as written, with a reminder to check them.
- **TLS.** redis:// is plaintext; managed Redis services need rediss://. mongodb+srv:// enables TLS by default.
- **Authentication database.** MongoDB authenticates against the database in the path unless \`authSource\` is set, a frequent cause of "Authentication failed" with Atlas.

## Privacy

Connection strings carry credentials, so the password is masked as **** in every output unless you switch it on, conversion runs entirely in your browser, and share links are disabled for this tool. Nothing you paste is stored, logged or sent to a server.`,
    faq: [
      {
        q: "How do I convert a MySQL URL to a Go DSN?",
        a: "mysql://user:pass@host:3306/db becomes user:pass@tcp(host:3306)/db. Paste the URL here to convert it, and add parseTime=true if you scan DATETIME columns into time.Time.",
      },
      {
        q: "What is the difference between redis:// and rediss://?",
        a: "rediss:// connects over TLS; redis:// is unencrypted. Use rediss:// for any Redis reached over the internet or a shared network.",
      },
      {
        q: "Why does my MongoDB connection fail with authentication failed?",
        a: "Often because the user was created in the admin database but the URL path names another database, which is used for authentication unless authSource is set. Add ?authSource=admin.",
      },
    ],
  },
  since: "2026-12-08",
});
