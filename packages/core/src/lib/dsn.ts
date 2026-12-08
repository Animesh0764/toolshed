/**
 * Database connection strings: parse URLs, libpq keyword/value strings, Go MySQL DSNs, JDBC and PDO DSNs
 * into one shape, and write that shape back out in each driver's syntax.
 */
import { ToolError } from "../errors";

export type Engine = "postgres" | "mysql" | "redis" | "mongodb";

export interface Host {
  host: string;
  port?: string;
}

export interface Dsn {
  engine: Engine;
  source: string; // which syntax was read
  user: string;
  password: string;
  hosts: Host[];
  database: string;
  params: [string, string][];
  srv: boolean; // mongodb+srv
  tls: boolean; // rediss:// or mongodb+srv
  socket: string; // unix socket directory or path
  warnings: string[];
}

export const DEFAULT_PORT: Record<Engine, string> = { postgres: "5432", mysql: "3306", redis: "6379", mongodb: "27017" };

const SCHEMES: Record<string, Engine> = {
  postgres: "postgres",
  postgresql: "postgres",
  mysql: "mysql",
  mariadb: "mysql",
  redis: "redis",
  rediss: "redis",
  mongodb: "mongodb",
  "mongodb+srv": "mongodb",
};

const dec = (s: string, warnings: string[], what: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    warnings.push(`The ${what} has a stray % that isn't valid percent-encoding; it was kept as written.`);
    return s;
  }
};

function empty(engine: Engine, source: string): Dsn {
  return {
    engine,
    source,
    user: "",
    password: "",
    hosts: [],
    database: "",
    params: [],
    srv: false,
    tls: false,
    socket: "",
    warnings: [],
  };
}

function parseHosts(s: string): Host[] {
  if (!s) return [];
  return s.split(",").map((h) => {
    const m = /^(\[[^\]]+\]|[^:]*)(?::(\d*))?$/.exec(h.trim());
    return m ? { host: m[1] as string, ...(m[2] ? { port: m[2] } : {}) } : { host: h.trim() };
  });
}

function parseUrl(input: string): Dsn {
  let s = input.trim();
  let source = "URL";
  if (/^jdbc:/i.test(s)) {
    s = s.slice(5);
    source = "JDBC URL";
  }
  const m = /^([a-z+]+):\/\/(.*)$/is.exec(s);
  const scheme = (m?.[1] ?? "").toLowerCase();
  const engine = SCHEMES[scheme];
  if (!m || !engine) throw new ToolError("parse_error", "Unrecognised connection string.", { hint: HINT });
  const d = empty(engine, source);
  d.srv = scheme === "mongodb+srv";
  d.tls = scheme === "rediss" || d.srv;
  let rest = m[2] as string;
  // Userinfo ends at the last @ before the host list, so an unencoded @ in a password still parses.
  const qAt = rest.indexOf("?");
  let at = qAt === -1 ? rest.lastIndexOf("@") : rest.lastIndexOf("@", qAt);
  if (at === -1 && qAt !== -1) at = rest.lastIndexOf("@"); // a ? inside an unencoded password
  if (at !== -1) {
    const info = rest.slice(0, at);
    rest = rest.slice(at + 1);
    const colon = info.indexOf(":");
    const rawUser = colon === -1 ? info : info.slice(0, colon);
    const rawPass = colon === -1 ? "" : info.slice(colon + 1);
    if (/[@/?#:[\] ]/.test(rawPass) || /[@/?#:[\] ]/.test(rawUser))
      d.warnings.push(
        "The user name or password contains characters (@ : / ? # or space) that must be percent-encoded in a URL; some drivers will misread it. The converted URL below encodes them.",
      );
    d.user = dec(rawUser, d.warnings, "user name");
    d.password = dec(rawPass, d.warnings, "password");
  }
  const pathAt = rest.search(/[/?]/);
  const hostPart = pathAt === -1 ? rest : rest.slice(0, pathAt);
  rest = pathAt === -1 ? "" : rest.slice(pathAt);
  d.hosts = parseHosts(dec(hostPart, d.warnings, "host"));
  const q = rest.indexOf("?");
  const path = (q === -1 ? rest : rest.slice(0, q)).replace(/^\//, "");
  d.database = dec(path, d.warnings, "database name");
  if (q !== -1)
    for (const pair of rest
      .slice(q + 1)
      .split("&")
      .filter(Boolean)) {
      const eq = pair.indexOf("=");
      const k = dec(eq === -1 ? pair : pair.slice(0, eq), d.warnings, "parameter");
      const v = dec(eq === -1 ? "" : pair.slice(eq + 1).replace(/\+/g, " "), d.warnings, "parameter");
      if (source === "JDBC URL" && (k === "user" || k === "password")) {
        if (k === "user") d.user = v;
        else d.password = v;
      } else if (engine === "postgres" && k === "host" && v.startsWith("/")) d.socket = v;
      else d.params.push([k, v]);
    }
  if (engine === "postgres") {
    const sock = d.hosts.find((h) => h.host.startsWith("/"));
    if (sock) {
      d.socket = sock.host;
      d.hosts = d.hosts.filter((h) => h !== sock);
    }
  }
  if (engine === "redis" && d.database && !/^\d+$/.test(d.database))
    d.warnings.push(`Redis databases are numbered; "${d.database}" isn't a number.`);
  return d;
}

/** libpq keyword/value: host=localhost port=5432 dbname='my db' (single quotes, backslash escapes). */
function parseKeywordValue(input: string): Dsn {
  const d = empty("postgres", "keyword/value");
  const re = /([A-Za-z_]+)\s*=\s*('(?:[^'\\]|\\.)*'|\S*)/g;
  let matched = 0;
  for (const m of input.matchAll(re)) {
    matched++;
    const k = (m[1] as string).toLowerCase();
    let v = m[2] as string;
    if (v.startsWith("'")) v = v.slice(1, -1).replace(/\\(.)/g, "$1");
    if (k === "host") {
      if (v.startsWith("/")) d.socket = v;
      else d.hosts = v.split(",").map((h) => ({ host: h }));
    } else if (k === "port") {
      const ports = v.split(",");
      d.hosts = d.hosts.map((h, i) => (ports[i] ? { ...h, port: ports[i] } : h));
    } else if (k === "dbname") d.database = v;
    else if (k === "user") d.user = v;
    else if (k === "password") d.password = v;
    else d.params.push([k, v]);
  }
  if (!matched) throw new ToolError("parse_error", "Unrecognised connection string.", { hint: HINT });
  // port may come before host
  const port = /(?:^|\s)port\s*=\s*(\d+)/.exec(input)?.[1];
  if (port && d.hosts.length && !d.hosts[0]?.port) d.hosts = d.hosts.map((h) => ({ ...h, port }));
  return d;
}

/** go-sql-driver/mysql: [user[:password]@][net[(addr)]]/dbname[?params] */
function parseGoMysql(input: string): Dsn {
  const d = empty("mysql", "Go MySQL DSN");
  const m = /^(?:(.*)@)?(?:(tcp|unix)?\(([^)]*)\))?\/([^?]*)(?:\?(.*))?$/s.exec(input.trim());
  if (!m) throw new ToolError("parse_error", "Unrecognised connection string.", { hint: HINT });
  const info = m[1] ?? "";
  const colon = info.indexOf(":");
  d.user = colon === -1 ? info : info.slice(0, colon);
  d.password = colon === -1 ? "" : info.slice(colon + 1);
  if (m[2] === "unix") d.socket = m[3] ?? "";
  else d.hosts = parseHosts(m[3] || "127.0.0.1:3306");
  d.database = m[4] ?? "";
  for (const pair of (m[5] ?? "").split("&").filter(Boolean)) {
    const [k = "", v = ""] = pair.split(/=(.*)/s);
    d.params.push([k, decodeURIComponent(v)]);
  }
  return d;
}

/** PHP PDO: pgsql:host=…;port=…;dbname=… or mysql:host=…;port=…;dbname=…;charset=… */
function parsePdo(input: string): Dsn {
  const m = /^(pgsql|mysql):(.*)$/is.exec(input.trim());
  if (!m) throw new ToolError("parse_error", "Unrecognised connection string.", { hint: HINT });
  const d = empty(m[1]?.toLowerCase() === "pgsql" ? "postgres" : "mysql", "PDO DSN");
  let host = "";
  let port = "";
  for (const part of (m[2] as string).split(/[;\s]+/).filter(Boolean)) {
    const [k = "", v = ""] = part.split(/=(.*)/s);
    const key = k.toLowerCase();
    if (key === "host") host = v;
    else if (key === "port") port = v;
    else if (key === "dbname") d.database = v;
    else if (key === "user") d.user = v;
    else if (key === "password") d.password = v;
    else if (key === "unix_socket") d.socket = v;
    else d.params.push([k, v]);
  }
  if (host) d.hosts = [{ host, ...(port ? { port } : {}) }];
  return d;
}

export const HINT =
  "Paste a URL (postgresql://, mysql://, redis://, mongodb://), a libpq string (host=… dbname=…), a JDBC URL, a Go MySQL DSN (user:pass@tcp(host:3306)/db) or a PDO DSN (pgsql:host=…;dbname=…).";

export function parseDsn(input: string): Dsn {
  const s = input.trim();
  if (/^(jdbc:)?[a-z+]+:\/\//i.test(s)) return parseUrl(s);
  if (/^(pgsql|mysql):[a-z_]+=/i.test(s)) return parsePdo(s);
  if (/(?:^|@)(?:tcp|unix)\(/.test(s) || /^[^=\s]*@?\/[^/]/.test(s)) return parseGoMysql(s);
  if (/^\s*[A-Za-z_]+\s*=/.test(s)) return parseKeywordValue(s);
  throw new ToolError("parse_error", "Unrecognised connection string.", { hint: HINT });
}

// ---------- writers ----------

const enc = (s: string) => encodeURIComponent(s);
const hostList = (d: Dsn, withDefault: boolean) =>
  d.hosts.map((h) => `${h.host}${h.port ? `:${h.port}` : withDefault ? `:${DEFAULT_PORT[d.engine]}` : ""}`).join(",");
const firstHost = (d: Dsn) => d.hosts[0]?.host ?? (d.socket ? "localhost" : "localhost");
const firstPort = (d: Dsn) => d.hosts[0]?.port ?? DEFAULT_PORT[d.engine];
const param = (d: Dsn, k: string) => d.params.find(([x]) => x === k)?.[1];
const query = (pairs: [string, string][]) => (pairs.length ? `?${pairs.map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&")}` : "");

export function toUrl(d: Dsn, password = d.password): string {
  const scheme =
    d.engine === "postgres"
      ? "postgresql"
      : d.engine === "redis"
        ? d.tls
          ? "rediss"
          : "redis"
        : d.engine === "mongodb"
          ? d.srv
            ? "mongodb+srv"
            : "mongodb"
          : "mysql";
  const auth = d.user || password ? `${enc(d.user)}${password ? `:${enc(password)}` : ""}@` : "";
  const pairs: [string, string][] = [...d.params];
  if (d.socket && d.engine === "postgres") pairs.unshift(["host", d.socket]);
  return `${scheme}://${auth}${hostList(d, false)}${d.database ? `/${enc(d.database)}` : ""}${query(pairs)}`;
}

const pgQuote = (v: string) => (v === "" || /[\s'\\]/.test(v) ? `'${v.replace(/([\\'])/g, "\\$1")}'` : v);

export function toKeywordValue(d: Dsn, password = d.password): string {
  const parts: string[] = [];
  if (d.socket) parts.push(`host=${pgQuote(d.socket)}`);
  else if (d.hosts.length) parts.push(`host=${d.hosts.map((h) => h.host).join(",")}`);
  if (d.hosts.some((h) => h.port)) parts.push(`port=${d.hosts.map((h) => h.port ?? DEFAULT_PORT.postgres).join(",")}`);
  if (d.database) parts.push(`dbname=${pgQuote(d.database)}`);
  if (d.user) parts.push(`user=${pgQuote(d.user)}`);
  if (password) parts.push(`password=${pgQuote(password)}`);
  for (const [k, v] of d.params) parts.push(`${k}=${pgQuote(v)}`);
  return parts.join(" ");
}

const PG_ENV: Record<string, string> = {
  sslmode: "PGSSLMODE",
  application_name: "PGAPPNAME",
  connect_timeout: "PGCONNECT_TIMEOUT",
  options: "PGOPTIONS",
  target_session_attrs: "PGTARGETSESSIONATTRS",
  sslrootcert: "PGSSLROOTCERT",
  sslcert: "PGSSLCERT",
  sslkey: "PGSSLKEY",
  channel_binding: "PGCHANNELBINDING",
  hostaddr: "PGHOSTADDR",
  client_encoding: "PGCLIENTENCODING",
};

const shQuote = (v: string) => (/^[A-Za-z0-9_./:,@%+=-]+$/.test(v) ? v : `'${v.replace(/'/g, `'"'"'`)}'`);

export function toPgEnv(d: Dsn, password = d.password): string {
  const lines: string[] = [];
  const host = d.socket || d.hosts.map((h) => h.host).join(",");
  if (host) lines.push(`PGHOST=${shQuote(host)}`);
  if (d.hosts.some((h) => h.port)) lines.push(`PGPORT=${d.hosts.map((h) => h.port ?? "5432").join(",")}`);
  if (d.database) lines.push(`PGDATABASE=${shQuote(d.database)}`);
  if (d.user) lines.push(`PGUSER=${shQuote(d.user)}`);
  if (password) lines.push(`PGPASSWORD=${shQuote(password)}`);
  for (const [k, v] of d.params) if (PG_ENV[k]) lines.push(`${PG_ENV[k]}=${shQuote(v)}`);
  return lines.join("\n");
}

export function toJdbc(d: Dsn, password = d.password): string {
  const sub = d.engine === "postgres" ? "postgresql" : "mysql";
  const pairs: [string, string][] = [];
  if (d.user) pairs.push(["user", d.user]);
  if (password) pairs.push(["password", password]);
  pairs.push(...d.params);
  return `jdbc:${sub}://${hostList(d, false) || "localhost"}/${enc(d.database)}${query(pairs)}`;
}

export function toPdo(d: Dsn): string {
  const parts = [d.socket ? `unix_socket=${d.socket}` : `host=${firstHost(d)}`, `port=${firstPort(d)}`];
  if (d.database) parts.push(`dbname=${d.database}`);
  const charset = param(d, "charset");
  if (d.engine === "mysql" && charset) parts.push(`charset=${charset}`);
  const ssl = param(d, "sslmode");
  if (d.engine === "postgres" && ssl) parts.push(`sslmode=${ssl}`);
  return `${d.engine === "postgres" ? "pgsql" : "mysql"}:${parts.join(";")}`;
}

const NPGSQL_SSL: Record<string, string> = {
  disable: "Disable",
  allow: "Allow",
  prefer: "Prefer",
  require: "Require",
  "verify-ca": "VerifyCA",
  "verify-full": "VerifyFull",
};

export function toDotnet(d: Dsn, password = d.password): string {
  const q = (v: string) => (/[;'"=]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  if (d.engine === "postgres") {
    const parts = [`Host=${d.socket || d.hosts.map((h) => h.host).join(",") || "localhost"}`, `Port=${firstPort(d)}`];
    if (d.database) parts.push(`Database=${q(d.database)}`);
    if (d.user) parts.push(`Username=${q(d.user)}`);
    if (password) parts.push(`Password=${q(password)}`);
    const ssl = param(d, "sslmode");
    if (ssl && NPGSQL_SSL[ssl]) parts.push(`SSL Mode=${NPGSQL_SSL[ssl]}`);
    return parts.join(";");
  }
  const parts = [`Server=${firstHost(d)}`, `Port=${firstPort(d)}`];
  if (d.database) parts.push(`Database=${q(d.database)}`);
  if (d.user) parts.push(`Uid=${q(d.user)}`);
  if (password) parts.push(`Pwd=${q(password)}`);
  return parts.join(";");
}

export function toGoMysql(d: Dsn, password = d.password): string {
  const auth = d.user || password ? `${d.user}${password ? `:${password}` : ""}@` : "";
  const addr = d.socket ? `unix(${d.socket})` : `tcp(${firstHost(d)}:${firstPort(d)})`;
  const pairs = d.params.length ? `?${d.params.map(([k, v]) => `${k}=${enc(v)}`).join("&")}` : "";
  return `${auth}${addr}/${d.database}${pairs}`;
}

export function toSqlalchemy(d: Dsn, password = d.password): string {
  const url = toUrl(d, password);
  return d.engine === "postgres" ? url.replace(/^postgresql:/, "postgresql+psycopg:") : url.replace(/^mysql:/, "mysql+pymysql:");
}

export function cliCommand(d: Dsn, password = d.password): string {
  switch (d.engine) {
    case "postgres":
      return `psql ${shQuote(toUrl(d, password))}`;
    case "mysql": {
      const parts = ["mysql", d.socket ? `--socket=${shQuote(d.socket)}` : `-h ${shQuote(firstHost(d))} -P ${firstPort(d)}`];
      if (d.user) parts.push(`-u ${shQuote(d.user)}`);
      if (password) parts.push("-p");
      if (d.database) parts.push(shQuote(d.database));
      return parts.join(" ");
    }
    case "redis": {
      const parts = ["redis-cli", `-h ${shQuote(firstHost(d))}`, `-p ${firstPort(d)}`];
      if (d.user) parts.push(`--user ${shQuote(d.user)}`);
      if (password) parts.push(`-a ${shQuote(password)}`);
      if (d.database && d.database !== "0") parts.push(`-n ${d.database}`);
      if (d.tls) parts.push("--tls");
      return parts.join(" ");
    }
    case "mongodb":
      return `mongosh ${shQuote(toUrl(d, password))}`;
  }
}
