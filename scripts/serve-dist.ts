/**
 * Serves apps/web/dist with the generated _headers applied (like Cloudflare Pages),
 * so E2E tests run under the real CSP. `astro preview` ignores _headers.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { ROOT } from "./lib";

const DIST = join(ROOT, "apps/web/dist");
const PORT = Number(process.env.PORT ?? 4321);

type Rule = { pattern: RegExp; set: [string, string][]; unset: string[] };
function parseHeaders(): Rule[] {
  const rules: Rule[] = [];
  let cur: Rule | undefined;
  for (const line of readFileSync(join(DIST, "_headers"), "utf8").split("\n")) {
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) {
      const re = `^${line
        .trim()
        .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*")}$`;
      cur = { pattern: new RegExp(re), set: [], unset: [] };
      rules.push(cur);
    } else if (cur) {
      const t = line.trim();
      if (t.startsWith("! ")) cur.unset.push(t.slice(2).toLowerCase());
      else {
        const i = t.indexOf(":");
        cur.set.push([t.slice(0, i).trim(), t.slice(i + 1).trim()]);
      }
    }
  }
  return rules;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

const rules = parseHeaders();
createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = join(DIST, path);
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  let status = 200;
  if (!existsSync(file)) {
    if (!path.endsWith("/") && existsSync(join(DIST, path, "index.html"))) {
      res.writeHead(308, { Location: `${path}/` }).end();
      return;
    }
    file = join(DIST, "404.html");
    status = 404;
    path = "/404.html";
  }
  const headers = new Map<string, [string, string]>();
  for (const r of rules) {
    if (!r.pattern.test(path)) continue;
    for (const u of r.unset) headers.delete(u);
    for (const [k, v] of r.set) headers.set(k.toLowerCase(), [k, v]);
  }
  res.writeHead(status, {
    "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    ...Object.fromEntries(headers.values()),
  });
  res.end(readFileSync(file));
}).listen(PORT, () => console.log(`serving dist with _headers on http://localhost:${PORT}`));
