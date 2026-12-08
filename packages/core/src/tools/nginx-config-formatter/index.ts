import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { type Directive, minify, type Node, parse, print } from "./parse";

const directives = (nodes: Node[]): Directive[] => nodes.filter((n): n is Directive => n.type === "directive");

function lint(nodes: Node[], warnings: string[], parentHeaders: Directive[] = [], ctx: Directive[] = []): void {
  const ds = directives(nodes);
  const here = ds.filter((d) => d.name === "add_header");
  // add_header inheritance: a block with its own add_header drops every add_header from outer levels.
  if (here.length && parentHeaders.length) {
    const lost = parentHeaders
      .map((h) => h.args[0])
      .filter((h) => !here.some((x) => x.args[0]?.toLowerCase() === h?.toLowerCase()));
    if (lost.length)
      warnings.push(
        `Line ${here[0]?.line}: add_header here replaces all outer add_header directives, so ${lost.join(", ")} ${lost.length === 1 ? "is" : "are"} no longer sent from this block. Repeat them, or use an include file.`,
      );
  }
  const inherited = here.length ? here : parentHeaders;
  for (const d of ds) {
    const where = `Line ${d.line}`;
    const args = d.args.map((a) => a.replace(/^["']|["']$/g, ""));
    switch (d.name) {
      case "server_tokens":
        if (args[0] === "on")
          warnings.push(`${where}: server_tokens on reveals the nginx version in headers and error pages; use off.`);
        break;
      case "ssl_protocols": {
        const old = args.filter((a) => ["SSLv2", "SSLv3", "TLSv1", "TLSv1.1"].includes(a));
        if (old.length)
          warnings.push(
            `${where}: ${old.join(", ")} ${old.length === 1 ? "is" : "are"} deprecated and insecure (RFC 8996); use TLSv1.2 TLSv1.3.`,
          );
        break;
      }
      case "autoindex":
        if (args[0] === "on") warnings.push(`${where}: autoindex on lists directory contents to anyone.`);
        break;
      case "if":
        if (
          ctx.at(-1)?.name === "location" &&
          d.block &&
          directives(d.block).some((x) => !["return", "rewrite", "set", "break"].includes(x.name))
        )
          warnings.push(
            `${where}: "if" inside location only works reliably with return or rewrite … last ("If is Evil" in the nginx docs); prefer map, try_files or separate locations.`,
          );
        break;
      case "alias": {
        const loc = [...ctx].reverse().find((c) => c.name === "location");
        const path = loc?.args.at(-1);
        if (loc && path && loc.args.length === 1 && !path.endsWith("/") && args[0]?.endsWith("/"))
          warnings.push(
            `${where}: location ${path} without a trailing slash plus an alias ending in / allows path traversal (${path}../). Use location ${path}/ or drop the slash from the alias.`,
          );
        break;
      }
      case "proxy_pass":
        if (ctx.at(-1)?.name === "location" && ctx.at(-1)?.args[0] === "~" && /^https?:\/\/[^/]+\/./.test(args[0] ?? ""))
          warnings.push(`${where}: proxy_pass with a URI part isn't allowed inside a regex location; nginx refuses to start.`);
        break;
      case "listen":
        if (args.includes("http2"))
          warnings.push(`${where}: "listen … http2" is deprecated since nginx 1.25.1; use a separate "http2 on;" directive.`);
        break;
      case "client_max_body_size":
        if (args[0] === "0") warnings.push(`${where}: client_max_body_size 0 disables the request body limit.`);
        break;
    }
    if (d.block) lint(d.block, warnings, inherited, [...ctx, d]);
  }
  // Duplicate simple directives at the same level (only for ones that can't repeat).
  const once = new Set(["root", "alias", "client_max_body_size", "worker_processes", "proxy_pass"]);
  const seen = new Map<string, number>();
  for (const d of ds) {
    if (!once.has(d.name) || d.block) continue;
    if (seen.has(d.name))
      warnings.push(
        `Line ${d.line}: ${d.name} is repeated in the same block (first on line ${seen.get(d.name)}); nginx rejects duplicates or only uses one.`,
      );
    else seen.set(d.name, d.line);
  }
}

export default defineTool({
  id: "nginx-config-formatter",
  name: "Nginx Config Formatter",
  short: "Format nginx.conf with consistent indentation and catch mistakes like alias traversal.",
  category: "backend",
  keywords: [
    "nginx config formatter",
    "nginx beautifier",
    "format nginx conf",
    "nginx config validator",
    "nginx syntax checker",
    "nginx add_header inheritance",
    "nginx alias traversal",
  ],
  aliases: ["nginx", "nginxfmt"],
  runtime: "pure",
  input: z.object({
    config: z.string().describe("nginx configuration").meta({ widget: "code", lang: "nginx" }),
    indent: z.enum(["4", "2", "tab"]).default("4").describe("Indent"),
    mode: z.enum(["format", "minify"]).default("format").describe("Output"),
  }),
  output: z.object({
    summary: z.string(),
    formatted: z.string(),
    servers: z.array(z.object({ listen: z.string(), serverName: z.string(), locations: z.number() })),
    warnings: z.array(z.string()),
  }),
  primary: "config",
  async run({ config, indent, mode }) {
    if (!config.trim())
      throw new ToolError("empty_input", "Paste an nginx configuration.", {
        hint: "A whole nginx.conf or a single server { … } block both work.",
      });
    const tree = parse(config.replace(/\r\n/g, "\n"));
    const warnings: string[] = [];
    lint(tree, warnings);
    const servers: { listen: string; serverName: string; locations: number }[] = [];
    const walk = (nodes: Node[]) => {
      for (const d of directives(nodes)) {
        if (d.name === "server" && d.block) {
          const inner = directives(d.block);
          const count = (ns: Node[]): number =>
            directives(ns).reduce((a, x) => a + (x.name === "location" ? 1 : 0) + (x.block ? count(x.block) : 0), 0);
          servers.push({
            listen:
              inner
                .filter((x) => x.name === "listen")
                .map((x) => x.args.join(" "))
                .join(", ") || "80 (default)",
            serverName: inner.find((x) => x.name === "server_name")?.args.join(" ") ?? "(none)",
            locations: count(d.block),
          });
        }
        if (d.block && d.name !== "server") walk(d.block);
      }
    };
    walk(tree);
    const formatted = mode === "minify" ? minify(tree) : `${print(tree, indent === "tab" ? "\t" : " ".repeat(Number(indent)))}\n`;
    const total = (ns: Node[]): number => directives(ns).reduce((a, d) => a + 1 + (d.block ? total(d.block) : 0), 0);
    return {
      summary: `${mode === "minify" ? "Minified" : "Formatted"} · ${total(tree)} directives · ${servers.length} server block${servers.length === 1 ? "" : "s"}${warnings.length ? ` · ${warnings.length} warning${warnings.length === 1 ? "" : "s"}` : ""}`,
      formatted,
      servers,
      warnings,
    };
  },
  examples: [
    {
      name: "Messy server block",
      input: {
        config:
          'server{listen 443 ssl;server_name example.com www.example.com;\nadd_header Strict-Transport-Security "max-age=63072000" always;\n  location /static {alias /var/www/static/;}\nlocation /api/ {\n        add_header X-Request-Id $request_id;\nproxy_pass http://127.0.0.1:8080; # app\n}}',
      },
      expect: {
        summary: "Formatted · 9 directives · 1 server block · 2 warnings",
        formatted:
          'server {\n    listen 443 ssl;\n    server_name example.com www.example.com;\n    add_header Strict-Transport-Security "max-age=63072000" always;\n    location /static {\n        alias /var/www/static/;\n    }\n    location /api/ {\n        add_header X-Request-Id $request_id;\n        proxy_pass http://127.0.0.1:8080; # app\n    }\n}\n',
        servers: [{ listen: "443 ssl", serverName: "example.com www.example.com", locations: 2 }],
        warnings: [
          "Line 3: location /static without a trailing slash plus an alias ending in / allows path traversal (/static../). Use location /static/ or drop the slash from the alias.",
          "Line 5: add_header here replaces all outer add_header directives, so Strict-Transport-Security is no longer sent from this block. Repeat them, or use an include file.",
        ],
      },
    },
    {
      name: "OpenResty Lua block, 2-space indent",
      input: {
        config:
          'http {\nserver {\nlisten 8080;\nlocation /hello {\ncontent_by_lua_block {\n    local name = ngx.var.arg_name or "world"\n    ngx.say("hello, ", name)\n}\n}\n}\n}',
        indent: "2",
      },
      expect: (o: unknown) =>
        (o as { formatted: string }).formatted ===
        'http {\n  server {\n    listen 8080;\n    location /hello {\n      content_by_lua_block {\n        local name = ngx.var.arg_name or "world"\n        ngx.say("hello, ", name)\n      }\n    }\n  }\n}\n',
    },
  ],
  related: ["docker-run-to-compose", "k8s-yaml-validator", "http-headers-analyzer", "cors-debugger"],
  seo: {
    title: "Nginx Config Formatter - beautify and check nginx.conf",
    description:
      "Format nginx.conf with consistent indentation, keep comments, and catch real mistakes: missing semicolons, alias traversal, add_header inheritance and old TLS.",
    intro:
      "Paste an nginx configuration, a full nginx.conf or a single server block, to re-indent it consistently and find mistakes nginx won't always tell you about.",
    body: `## Formatting

The formatter tokenizes the configuration the way nginx does: directives end with \`;\`, blocks use braces, \`#\` starts a comment, and quoted strings and \`\${variables}\` are kept intact. It then prints one directive per line with consistent indentation (4 spaces, 2 spaces or tabs), normalizes the spacing between arguments, keeps comments, including ones at the end of a line, and collapses runs of blank lines to one. OpenResty \`*_by_lua_block\` bodies are Lua, not nginx syntax, so they're kept verbatim and only re-indented. Minify mode puts everything on one line and drops comments.

## Syntax errors

Missing semicolons, unbalanced braces and unterminated quotes are reported with the line number, before you reload nginx and find out the hard way.

## Mistakes it warns about

- **alias traversal** ("off-by-slash"): \`location /static { alias /var/www/static/; }\` lets \`/static../\` read files outside the directory. The location and the alias must both end in \`/\` or neither.
- **add_header inheritance**: a location with any \`add_header\` silently drops every \`add_header\` from the server or http level, so security headers like HSTS or CSP disappear for that location.
- **if in location** with anything other than return or rewrite, which behaves unexpectedly ("If is Evil").
- **proxy_pass with a URI inside a regex location**, which stops nginx from starting.
- **Deprecated or risky settings**: TLSv1 and TLSv1.1, \`listen … http2\` (deprecated since 1.25.1), \`server_tokens on\`, \`autoindex on\`, \`client_max_body_size 0\`, and repeated directives such as two \`root\` lines in one block.

The summary also lists each server block with its listen addresses, server names and number of locations.

## What it doesn't do

It isn't nginx: it doesn't load modules or resolve \`include\` directives, so each file is checked on its own. It doesn't check that included files, certificates or upstreams exist, or validate every directive's arguments. Run \`nginx -t\` on the server before reloading.`,
    faq: [
      {
        q: "Why are my security headers missing on some locations?",
        a: "add_header is inherited only if the current block has no add_header of its own. One add_header in a location drops all outer ones; repeat them or use an include.",
      },
      {
        q: "What is the nginx alias off-by-slash vulnerability?",
        a: "With location /static and alias /var/www/static/, a request for /static../secret reads /var/www/secret. Make both end in a slash, or neither.",
      },
      {
        q: "Does formatting change how nginx behaves?",
        a: "No. Only whitespace and indentation change; directives, arguments, quotes and comments are kept exactly.",
      },
    ],
  },
  since: "2026-12-05",
});
