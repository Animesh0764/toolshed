import { describe, expect, it } from "vitest";
import { parseDsn, toGoMysql, toJdbc, toKeywordValue, toPgEnv, toUrl } from "./dsn";

describe("dsn parsing", () => {
  it("decodes percent-encoded credentials and re-encodes them", () => {
    const d = parseDsn("postgresql://us%40er:p%40ss%2Fw%3Ard@h/db");
    expect(d).toMatchObject({ user: "us@er", password: "p@ss/w:rd", database: "db" });
    expect(toUrl(d)).toBe("postgresql://us%40er:p%40ss%2Fw%3Ard@h/db");
  });

  it("tolerates an unencoded @ in the password, with a warning", () => {
    const d = parseDsn("postgres://app:p@ss@db.example.com:5432/app");
    expect(d).toMatchObject({ user: "app", password: "p@ss", hosts: [{ host: "db.example.com", port: "5432" }] });
    expect(d.warnings.join()).toMatch(/percent-encoded/);
  });

  it("reads multiple hosts, IPv6 and unix sockets", () => {
    expect(parseDsn("postgresql://h1:5432,h2:5433/db").hosts).toEqual([
      { host: "h1", port: "5432" },
      { host: "h2", port: "5433" },
    ]);
    expect(parseDsn("postgresql://[::1]:5432/db").hosts).toEqual([{ host: "[::1]", port: "5432" }]);
    expect(parseDsn("postgresql:///db?host=/var/run/postgresql").socket).toBe("/var/run/postgresql");
    expect(parseDsn("postgresql://%2Fvar%2Frun%2Fpostgresql/db").socket).toBe("/var/run/postgresql");
  });

  it("reads libpq key=value with quoting and escapes", () => {
    const d = parseDsn(`host=db port=6432 dbname='my db' user=app password='it\\'s' sslmode=require`);
    expect(d).toMatchObject({
      hosts: [{ host: "db", port: "6432" }],
      database: "my db",
      password: "it's",
      params: [["sslmode", "require"]],
    });
    expect(toKeywordValue(d)).toBe("host=db port=6432 dbname='my db' user=app password='it\\'s' sslmode=require");
  });

  it("reads JDBC URLs, moving user and password out of the query", () => {
    const d = parseDsn("jdbc:postgresql://db:5432/app?user=u&password=p&ssl=true");
    expect(d).toMatchObject({ engine: "postgres", user: "u", password: "p", params: [["ssl", "true"]] });
    expect(toJdbc(d)).toBe("jdbc:postgresql://db:5432/app?user=u&password=p&ssl=true");
  });

  it("reads Go MySQL DSNs, including unix sockets and passwords with @", () => {
    expect(parseDsn("u:p@ss@tcp(127.0.0.1:3306)/db")).toMatchObject({ engine: "mysql", user: "u", password: "p@ss" });
    expect(parseDsn("u@unix(/tmp/mysql.sock)/db").socket).toBe("/tmp/mysql.sock");
    expect(parseDsn("u:p@/db").hosts).toEqual([{ host: "127.0.0.1", port: "3306" }]);
    const d = parseDsn("mysql://u:p@db:3306/shop?charset=utf8mb4");
    expect(toGoMysql(d)).toBe("u:p@tcp(db:3306)/shop?charset=utf8mb4");
  });

  it("reads PDO DSNs", () => {
    expect(parseDsn("pgsql:host=db;port=5433;dbname=app")).toMatchObject({
      engine: "postgres",
      database: "app",
      hosts: [{ host: "db", port: "5433" }],
    });
    expect(parseDsn("mysql:host=db;dbname=shop;charset=utf8mb4")).toMatchObject({
      engine: "mysql",
      params: [["charset", "utf8mb4"]],
    });
  });

  it("writes shell-safe environment variables", () => {
    expect(toPgEnv(parseDsn("postgresql://app:it's%20ok@db/app"))).toBe(
      "PGHOST=db\nPGDATABASE=app\nPGUSER=app\nPGPASSWORD='it'\"'\"'s ok'",
    );
  });

  it("rejects unknown formats with a hint", () => {
    expect(() => parseDsn("sqlserver://x")).toThrow(/Unrecognised/);
    expect(() => parseDsn("just some text")).toThrow(/Unrecognised/);
  });
});
