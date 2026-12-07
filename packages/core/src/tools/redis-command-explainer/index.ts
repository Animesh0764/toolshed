import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { shellWords } from "../../lib/shell";
import { COMMANDS, CONTAINERS } from "./commands";

/** Specific advice that depends on the arguments, not just the command name. */
function argWarnings(name: string, args: string[]): string[] {
  const up = args.map((a) => a.toUpperCase());
  const w: string[] = [];
  if (name === "SET" && up.includes("NX") && !up.some((a) => ["EX", "PX", "EXAT", "PXAT"].includes(a)))
    w.push("SET … NX without an expiry: if this is a lock and the holder crashes, it is never released. Add EX or PX.");
  if (name === "SET" && up.includes("KEEPTTL") && up.some((a) => ["EX", "PX"].includes(a)))
    w.push("KEEPTTL can't be combined with EX/PX.");
  if (name === "LRANGE" && args[1] === "0" && args[2] === "-1")
    w.push("LRANGE 0 -1 returns the whole list; page through long lists instead.");
  if (name === "ZRANGE" && args[1] === "0" && args[2] === "-1")
    w.push("ZRANGE 0 -1 returns the whole sorted set; use LIMIT or smaller ranges for big sets.");
  if (["SCAN", "HSCAN", "SSCAN", "ZSCAN"].includes(name) && !up.includes("COUNT"))
    w.push("Without COUNT each call returns about 10 items; a larger COUNT (100–1000) means fewer round trips.");
  if (name === "KEYS" && args[0] && args[0] !== "*")
    w.push(`Even with a pattern, KEYS ${args[0]} checks every key in the database.`);
  if (["FLUSHALL", "FLUSHDB"].includes(name) && !up.includes("ASYNC"))
    w.push(`${name} without ASYNC frees memory on the main thread; add ASYNC on big datasets.`);
  if (["BLPOP", "BRPOP", "BZPOPMIN", "BLMOVE"].includes(name) && args.at(-1) === "0")
    w.push("A timeout of 0 blocks forever; that connection can't be used for anything else meanwhile.");
  if (["XREAD", "XREADGROUP"].includes(name) && up.includes("BLOCK")) {
    const v = args[up.indexOf("BLOCK") + 1];
    if (v === "0") w.push("BLOCK 0 waits forever; use a dedicated connection.");
  }
  if (name === "XADD" && !up.some((a) => a === "MAXLEN" || a === "MINID"))
    w.push("XADD without MAXLEN or MINID: the stream grows without bound. Use MAXLEN ~ N to cap it cheaply.");
  if (name === "EXPIRE" && args[1] && Number(args[1]) <= 0) w.push("A TTL of 0 or less deletes the key immediately.");
  if (name === "DEL" && args.length > 0)
    w.push("DEL frees memory synchronously; for big collections UNLINK avoids blocking the server.");
  if (name === "EVAL" && args[1] === "0" && args.length > 2)
    w.push(
      "numkeys is 0 but extra arguments are passed; if the script touches keys, declare them in KEYS so it works with Redis Cluster.",
    );
  return w;
}

export default defineTool({
  id: "redis-command-explainer",
  name: "Redis Command Explainer",
  short: "Explain Redis commands: what they do, time complexity, and what's risky in production.",
  category: "backend",
  keywords: [
    "redis command explainer",
    "redis time complexity",
    "redis commands cheat sheet",
    "redis keys vs scan",
    "redis big o",
    "is redis command blocking",
    "redis del vs unlink",
  ],
  aliases: ["redis"],
  runtime: "pure",
  input: z.object({
    commands: z.string().describe("Redis commands, one per line (redis-cli syntax)").meta({ widget: "code", lang: "shell" }),
  }),
  output: z.object({
    summary: z.string(),
    commands: z.array(
      z.object({
        command: z.string(),
        group: z.string(),
        complexity: z.string(),
        does: z.string(),
        usage: z.string(),
        kind: z.string().describe("read, write, blocking"),
        warnings: z.array(z.string()),
      }),
    ),
    unknown: z.array(z.string()),
  }),
  primary: "commands",
  async run({ commands }) {
    const lines = commands
      .split("\n")
      .map((l) => l.trim().replace(/^(\d+\.\d+\.\d+\.\d+|[\w.-]+)?(:\d+)?>\s*/, ""))
      .filter((l) => l && !l.startsWith("#"));
    if (!lines.length)
      throw new ToolError("empty_input", "Enter one or more Redis commands.", {
        hint: "For example: SET session:42 abc EX 3600 NX",
      });
    const out: {
      command: string;
      group: string;
      complexity: string;
      does: string;
      usage: string;
      kind: string;
      warnings: string[];
    }[] = [];
    const unknown: string[] = [];
    for (const line of lines) {
      let words: string[];
      try {
        words = shellWords(line).flat();
      } catch {
        words = line.split(/\s+/);
      }
      const name = (words[0] ?? "").toUpperCase();
      const sub = (words[1] ?? "").toUpperCase();
      const c = COMMANDS[name];
      if (!c) {
        unknown.push(CONTAINERS.has(name) && sub ? `${name} ${sub}` : name);
        continue;
      }
      const args = words.slice(1);
      const warnings = [...(c.note ? [c.note] : []), ...argWarnings(name, args)];
      const kind = [c.write ? "write" : "read", c.blocking ? "blocking" : ""].filter(Boolean).join(", ");
      out.push({
        command: CONTAINERS.has(name) && sub ? `${name} ${sub}` : name,
        group: c.group,
        complexity: c.complexity,
        does: c.summary,
        usage: `${name} ${c.args}`.trim(),
        kind,
        warnings,
      });
    }
    const risky = out.filter((c) => c.warnings.length).length;
    return {
      summary: `${out.length} command${out.length === 1 ? "" : "s"} explained${risky ? ` · ${risky} with warnings` : ""}${unknown.length ? ` · ${unknown.length} not in the reference (${unknown.join(", ")})` : ""}`,
      commands: out,
      unknown,
    };
  },
  examples: [
    {
      name: "A lock, a scan and a cleanup",
      input: { commands: "SET lock:order:42 worker-1 NX\nKEYS session:*\nDEL cart:42" },
      expect: (o: unknown) => {
        const out = o as { summary: string; commands: { command: string; warnings: string[] }[] };
        return (
          out.summary === "3 commands explained · 3 with warnings" &&
          out.commands[0]?.warnings[0]?.startsWith("SET … NX without an expiry") === true
        );
      },
    },
    {
      name: "Leaderboard",
      input: {
        commands: '127.0.0.1:6379> ZINCRBY leaderboard 10 "user:7"\n127.0.0.1:6379> ZRANGE leaderboard 0 9 REV WITHSCORES',
      },
      expect: (o: unknown) => {
        const c = (o as { commands: { complexity: string; warnings: string[] }[] }).commands;
        return c[0]?.complexity === "O(log(N))" && c[1]?.warnings.length === 0;
      },
    },
  ],
  related: ["cron-explainer", "pg-explain-visualizer", "sql-formatter", "docker-run-to-compose"],
  references: [
    { label: "Redis command reference", url: "https://redis.io/docs/latest/commands/" },
    {
      label: "Redis latency diagnosis",
      url: "https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/",
    },
  ],
  seo: {
    title: "Redis Command Explainer — time complexity and pitfalls",
    description:
      "Paste Redis commands to see what each does, its Big-O time complexity, whether it writes or blocks, and pitfalls like KEYS, locks without TTL and DEL.",
    intro:
      "Paste one or more Redis commands, as typed in redis-cli or copied from a slow log, to see what each does, how expensive it is and what can go wrong in production.",
    body: `## Why complexity matters in Redis

Redis executes commands on a single main thread. A command that takes 200 ms doesn't just slow its own client: every other client waits too. That's why the documented time complexity of each command matters more than in most databases, and why a handful of commands cause most Redis incidents. This tool shows, for each command you paste:

- **what it does**, in a sentence, and its full syntax;
- its **time complexity** as documented on redis.io, with what N means for that command;
- whether it's a **read**, a **write** or **blocking**;
- **warnings** for the command and for the specific arguments you used.

It covers about 120 commonly used commands across strings, hashes, lists, sets, sorted sets, streams, pub/sub, transactions, Lua scripting, HyperLogLog, bitmaps, geo and server administration. You can paste lines straight from redis-cli, including the \`127.0.0.1:6379>\` prompt.

## Common production pitfalls it catches

- **KEYS** walks the entire keyspace in one call, even with a pattern. Use **SCAN** with MATCH and a COUNT of a few hundred.
- **Locks with SET NX but no expiry** stay forever if the holder crashes. Always add EX or PX.
- **DEL** on a big hash, set or list frees memory synchronously; **UNLINK** does it in the background.
- **HGETALL, SMEMBERS, LRANGE 0 -1** return whole collections in one reply; fine when small, painful when they grow.
- **XADD** without MAXLEN or MINID lets a stream grow until memory runs out.
- **FLUSHALL/FLUSHDB** without ASYNC, **SAVE** instead of BGSAVE, and **MONITOR** on a busy server all stall production.
- Deprecated forms such as SETNX, SETEX, HMSET and ZRANGEBYSCORE, with their modern replacements.

## Finding slow commands

Run \`SLOWLOG GET 20\` to see recent commands that exceeded the slow-log threshold, then paste them here. \`LATENCY DOCTOR\` and \`INFO commandstats\` give the bigger picture: which commands run most often and how long they take on average.`,
    faq: [
      {
        q: "Why shouldn't I use KEYS in production?",
        a: "KEYS checks every key in the database in a single blocking call, so with millions of keys it stalls all clients. SCAN returns the same keys incrementally with a cursor.",
      },
      {
        q: "What's the difference between DEL and UNLINK?",
        a: "Both remove keys immediately. DEL also frees the memory on the main thread, which is slow for big collections; UNLINK frees it in a background thread.",
      },
      {
        q: "Is Redis single-threaded?",
        a: "Command execution happens on one main thread, so one slow command delays every client. Since Redis 6, network I/O can use extra threads, and UNLINK and FLUSHALL ASYNC free memory in the background.",
      },
    ],
  },
  since: "2026-12-05",
});
