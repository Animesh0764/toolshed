import { z } from "zod";
import { defineTool } from "../../define";
import { all, first, type HeaderBlock, joined, parseHeaderBlock } from "../../lib/http-headers";

type Status = "good" | "warn" | "bad" | "missing" | "info";
interface Finding {
  header: string;
  status: Status;
  note: string;
}

function security(h: HeaderBlock, html: boolean): Finding[] {
  const f: Finding[] = [];
  const add = (header: string, status: Status, note: string) => f.push({ header, status, note });

  const hsts = first(h, "strict-transport-security");
  if (!hsts)
    add(
      "Strict-Transport-Security",
      "missing",
      "Without HSTS, a first visit over http:// can be downgraded. Add max-age=31536000; includeSubDomains.",
    );
  else {
    const age = Number(/max-age=(\d+)/i.exec(hsts)?.[1] ?? 0);
    if (age < 15552000)
      add("Strict-Transport-Security", "warn", `max-age is ${age} s; use at least 6 months (15552000), ideally 1 year.`);
    else
      add(
        "Strict-Transport-Security",
        "good",
        `${Math.round(age / 86400)} days${/includeSubDomains/i.test(hsts) ? ", includes subdomains" : ""}${/preload/i.test(hsts) ? ", preload" : ""}.`,
      );
  }

  const csp = joined(h, "content-security-policy");
  if (!csp) {
    if (first(h, "content-security-policy-report-only"))
      add(
        "Content-Security-Policy",
        "warn",
        "Only Content-Security-Policy-Report-Only is set: violations are reported but nothing is blocked.",
      );
    else if (html)
      add(
        "Content-Security-Policy",
        "missing",
        "No CSP: injected scripts run with full access. Start with default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'.",
      );
  } else {
    const issues: string[] = [];
    const dir = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s+([^;]*)`, "i").exec(csp)?.[1] ?? null;
    const scripts = dir("script-src") ?? dir("default-src");
    if (scripts === null) issues.push("no script-src or default-src, so scripts aren't restricted");
    else {
      if (/'unsafe-inline'/.test(scripts) && !/'nonce-|'sha(256|384|512)-|'strict-dynamic'/.test(scripts))
        issues.push("'unsafe-inline' scripts defeat most of CSP's XSS protection");
      if (/'unsafe-eval'/.test(scripts)) issues.push("'unsafe-eval' allows eval()");
      if (/(^|\s)(\*|https?:|data:)(\s|$)/.test(scripts)) issues.push("scripts allowed from any host (*, https: or data:)");
    }
    if (dir("object-src") === null && !/'none'/.test(dir("default-src") ?? "")) issues.push("object-src isn't 'none'");
    if (dir("base-uri") === null) issues.push("base-uri isn't set");
    add(
      "Content-Security-Policy",
      issues.length ? "warn" : "good",
      issues.length ? `${issues.join("; ")}.` : "Restricts scripts without unsafe-inline.",
    );
  }

  const xcto = first(h, "x-content-type-options");
  add(
    "X-Content-Type-Options",
    xcto?.toLowerCase() === "nosniff" ? "good" : "missing",
    xcto?.toLowerCase() === "nosniff" ? "nosniff." : "Set nosniff so browsers don't guess content types (MIME sniffing).",
  );

  const xfo = first(h, "x-frame-options");
  if (/frame-ancestors/i.test(csp)) add("Framing", "good", "Controlled by CSP frame-ancestors.");
  else if (xfo) add("Framing", /deny|sameorigin/i.test(xfo) ? "good" : "warn", `X-Frame-Options: ${xfo}.`);
  else if (html)
    add("Framing", "missing", "Any site can frame this page (clickjacking). Add CSP frame-ancestors 'none' (or 'self').");

  const rp = first(h, "referrer-policy");
  if (!rp)
    add(
      "Referrer-Policy",
      html ? "missing" : "info",
      "Browsers default to strict-origin-when-cross-origin, which is reasonable; set it explicitly to be sure.",
    );
  else add("Referrer-Policy", /unsafe-url|no-referrer-when-downgrade/.test(rp) ? "warn" : "good", rp);

  if (first(h, "permissions-policy")) add("Permissions-Policy", "good", "Set.");
  else if (html)
    add("Permissions-Policy", "info", "Optional: disable features you don't use, e.g. camera=(), microphone=(), geolocation=().");

  for (const [name, label] of [
    ["server", "Server"],
    ["x-powered-by", "X-Powered-By"],
    ["x-aspnet-version", "X-AspNet-Version"],
  ] as const) {
    const v = first(h, name);
    if (v && /\d/.test(v)) add(label, "warn", `"${v}" reveals software versions; remove the version or the header.`);
  }

  for (const c of all(h, "set-cookie")) {
    const name = c.split("=")[0]?.trim() ?? "cookie";
    const attrs = c.toLowerCase();
    const issues: string[] = [];
    if (!/;\s*secure/.test(attrs)) issues.push("no Secure");
    if (!/;\s*httponly/.test(attrs) && /sess|auth|token|sid|jwt/i.test(name))
      issues.push("no HttpOnly on what looks like a session cookie");
    if (!/;\s*samesite=/.test(attrs)) issues.push("no SameSite (defaults to Lax in Chrome, not in all browsers)");
    if (/samesite=none/.test(attrs) && !/;\s*secure/.test(attrs))
      issues.push("SameSite=None requires Secure, so browsers reject it");
    if (
      name.startsWith("__Host-") &&
      (!/;\s*secure/.test(attrs) || /;\s*domain=/.test(attrs) || !/;\s*path=\/(\s*;|$)/.test(attrs))
    )
      issues.push("__Host- cookies need Secure, Path=/ and no Domain");
    add(
      `Set-Cookie ${name}`,
      issues.length ? (issues.some((i) => /reject|need/.test(i)) ? "bad" : "warn") : "good",
      issues.length ? `${issues.join("; ")}.` : "Secure, HttpOnly/SameSite set.",
    );
  }
  return f;
}

function caching(h: HeaderBlock): Finding[] {
  const f: Finding[] = [];
  const cc = joined(h, "cache-control").toLowerCase();
  const hasCookie = all(h, "set-cookie").length > 0;
  if (!cc) {
    f.push({
      header: "Cache-Control",
      status: "warn",
      note: "Missing: browsers and CDNs apply heuristic caching (often 10% of the age since Last-Modified). Set it explicitly.",
    });
  } else {
    const parts: string[] = [];
    const maxAge = /max-age=(\d+)/.exec(cc)?.[1];
    const sMaxAge = /s-maxage=(\d+)/.exec(cc)?.[1];
    if (cc.includes("no-store")) parts.push("never stored");
    else if (cc.includes("no-cache")) parts.push("stored but revalidated on every use");
    if (maxAge) parts.push(`fresh for ${maxAge} s in browsers`);
    if (sMaxAge) parts.push(`${sMaxAge} s in shared caches`);
    if (cc.includes("immutable")) parts.push("immutable (no revalidation on reload)");
    if (cc.includes("private")) parts.push("browser only, not CDNs");
    f.push({ header: "Cache-Control", status: "info", note: `${parts.join(", ") || cc}.` });
    if (hasCookie && cc.includes("public"))
      f.push({
        header: "Cache-Control",
        status: "bad",
        note: "public with Set-Cookie: a shared cache may store one user's cookie and serve it to others. Use private or no-store.",
      });
    if (cc.includes("no-cache") && cc.includes("max-age") && !cc.includes("max-age=0"))
      f.push({
        header: "Cache-Control",
        status: "warn",
        note: "no-cache overrides max-age: the response is always revalidated.",
      });
  }
  const validators = [first(h, "etag") && "ETag", first(h, "last-modified") && "Last-Modified"].filter(Boolean);
  if (!cc.includes("no-store"))
    f.push({
      header: "Validators",
      status: validators.length ? "good" : "info",
      note: validators.length
        ? `${validators.join(" and ")} allow cheap 304 revalidation.`
        : "No ETag or Last-Modified, so revalidation downloads the full body again.",
    });
  const vary = first(h, "vary");
  if (vary === "*") f.push({ header: "Vary", status: "warn", note: "Vary: * makes the response effectively uncacheable." });
  else if (vary && /user-agent/i.test(vary))
    f.push({ header: "Vary", status: "warn", note: "Vary: User-Agent fragments caches into thousands of variants." });
  return f;
}

function cors(h: HeaderBlock): Finding[] {
  const f: Finding[] = [];
  const acao = first(h, "access-control-allow-origin");
  if (!acao) return f;
  const creds = first(h, "access-control-allow-credentials") === "true";
  if (acao === "*" && creds)
    f.push({
      header: "Access-Control-Allow-Origin",
      status: "bad",
      note: "* with Allow-Credentials: true is rejected by browsers; echo the specific origin instead.",
    });
  else if (acao !== "*" && !/origin/i.test(first(h, "vary") ?? ""))
    f.push({
      header: "Access-Control-Allow-Origin",
      status: "warn",
      note: "A specific origin without Vary: Origin lets caches serve one origin's response to another.",
    });
  else
    f.push({
      header: "Access-Control-Allow-Origin",
      status: "info",
      note: acao === "*" ? "Any origin may read this response (no credentials)." : `Only ${acao} may read this response.`,
    });
  return f;
}

export default defineTool({
  id: "http-headers-analyzer",
  name: "HTTP Headers Analyzer",
  short: "Security and caching review of response headers: CSP, HSTS, cookies, Cache-Control.",
  category: "api",
  keywords: [
    "http headers analyzer",
    "security headers check",
    "csp checker",
    "hsts check",
    "cache-control explained",
    "set-cookie samesite",
    "response headers review",
  ],
  aliases: ["headers", "security-headers"],
  runtime: "pure",
  input: z.object({
    headers: z.string().describe("Response headers (from curl -I, devtools or logs)").meta({
      widget: "code",
      placeholder: "HTTP/2 200\ncontent-type: text/html; charset=utf-8\ncache-control: public, max-age=300",
    }),
  }),
  output: z.object({
    summary: z.string(),
    findings: z.array(
      z.object({ header: z.string(), status: z.enum(["good", "warn", "bad", "missing", "info"]), note: z.string() }),
    ),
    warnings: z.array(z.string()),
  }),
  primary: "headers",
  async run({ headers }) {
    const h = parseHeaderBlock(headers);
    const ct = first(h, "content-type") ?? "";
    const html = !ct || /html/i.test(ct);
    const warnings: string[] = [];
    if (!ct) warnings.push("No Content-Type; HTML-only checks (CSP, framing) were applied anyway.");
    else if (/^text\//.test(ct) && !/charset=/i.test(ct))
      warnings.push(`Content-Type ${ct} has no charset; browsers may guess wrong. Add ; charset=utf-8.`);
    const findings = [...security(h, html), ...caching(h), ...cors(h)];
    const count = (s: Status) => findings.filter((x) => x.status === s).length;
    return {
      summary: `${count("good")} good · ${count("warn")} to improve · ${count("bad")} problems · ${count("missing")} missing${h.status ? ` · status ${h.status}` : ""}`,
      findings,
      warnings,
    };
  },
  examples: [
    {
      name: "Typical app response",
      input: {
        headers:
          'HTTP/2 200\ncontent-type: text/html; charset=utf-8\nserver: nginx/1.25.3\nx-powered-by: Express\ncache-control: public, max-age=600\nset-cookie: session=abc123; Path=/; HttpOnly\netag: "5f2a"\nstrict-transport-security: max-age=86400',
      },
      expect: (o: unknown) => {
        const f = (o as { findings: { header: string; status: string }[] }).findings;
        const s = (h: string) => f.find((x) => x.header === h)?.status;
        return (
          s("Strict-Transport-Security") === "warn" &&
          s("Content-Security-Policy") === "missing" &&
          s("Server") === "warn" &&
          f.some((x) => x.header === "Cache-Control" && x.status === "bad")
        );
      },
    },
    {
      name: "Hardened static asset",
      input: {
        headers:
          "HTTP/2 200\ncontent-type: application/javascript; charset=utf-8\ncache-control: public, max-age=31536000, immutable\nstrict-transport-security: max-age=63072000; includeSubDomains; preload\nx-content-type-options: nosniff\nreferrer-policy: strict-origin-when-cross-origin\nvary: Accept-Encoding",
      },
      expect: (o: unknown) =>
        !(o as { findings: { status: string }[] }).findings.some((x) => x.status === "bad" || x.status === "missing"),
    },
  ],
  related: ["cors-debugger", "http-status", "curl-converter", "user-agent-parser"],
  references: [
    { label: "MDN: HTTP headers", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers" },
    { label: "OWASP Secure Headers Project", url: "https://owasp.org/www-project-secure-headers/" },
    { label: "RFC 9111: HTTP Caching", url: "https://www.rfc-editor.org/rfc/rfc9111" },
  ],
  seo: {
    title: "HTTP Headers Analyzer - security and caching review",
    description:
      "Paste HTTP response headers to check security (CSP, HSTS, framing, nosniff, cookie flags) and caching (Cache-Control, ETag, Vary), with concrete fixes.",
    intro:
      "Paste the headers from curl -I or your browser's Network tab and get a reviewer's read: which security headers are missing or weak, what Cache-Control actually does, and cookie and CORS mistakes.",
    body: `## What this tool does

It reads a raw block of HTTP response headers, including the status line and duplicates such as several \`Set-Cookie\` lines, and checks them the way a security reviewer and a performance engineer would. Nothing is fetched: paste what you got from \`curl -sI https://example.com\`, from the browser's Network tab, or from a log, so it works for internal and staging hosts too.

## Security checks

- **Strict-Transport-Security**: present, \`max-age\` of at least six months, \`includeSubDomains\`, \`preload\`.
- **Content-Security-Policy**: whether scripts are actually restricted; \`'unsafe-inline'\` without nonces or hashes, \`'unsafe-eval'\`, wildcard sources, missing \`object-src 'none'\` and \`base-uri\`, and Report-Only policies that enforce nothing.
- **Framing**: \`frame-ancestors\` or \`X-Frame-Options\` against clickjacking.
- **X-Content-Type-Options: nosniff**, **Referrer-Policy**, **Permissions-Policy**.
- **Version leaks** in \`Server\`, \`X-Powered-By\` and \`X-AspNet-Version\`.
- **Cookies**: \`Secure\`, \`HttpOnly\` on session cookies, \`SameSite\`, \`SameSite=None\` without \`Secure\` (rejected by browsers) and the \`__Host-\` prefix rules.

## Caching

\`Cache-Control\` is translated into plain English (stored or not, for how long, in browsers or CDNs, \`immutable\`), and the dangerous combinations are flagged: \`public\` on a response that sets a cookie, which can leak one user's session to another through a CDN; \`no-cache\` together with \`max-age\`; missing validators (\`ETag\`, \`Last-Modified\`) that make every revalidation a full download; and \`Vary\` values that destroy cache hit rates.

## CORS

If \`Access-Control-Allow-Origin\` is present, the tool checks the classic mistakes: \`*\` with credentials, and a specific origin without \`Vary: Origin\`. For a full request-and-response analysis, use the CORS debugger.

## Privacy

Headers can include session cookies and internal host names. The analysis runs in your browser, and nothing you paste is sent or stored.

## Context matters

Some headers matter only for HTML pages (CSP, framing); the tool uses \`Content-Type\` to decide. Treat "info" findings as suggestions and "bad" ones as bugs.`,
    faq: [
      {
        q: "Which security headers should every site have?",
        a: "Strict-Transport-Security, Content-Security-Policy (with frame-ancestors), X-Content-Type-Options: nosniff and Referrer-Policy. Cookies should be Secure, HttpOnly where possible, and have a SameSite attribute.",
      },
      {
        q: "What's the difference between no-cache and no-store?",
        a: "no-store means never save the response. no-cache means it may be saved but must be revalidated with the server before every use, which is cheap when the response has an ETag.",
      },
      {
        q: "How do I get a site's response headers?",
        a: "Run curl -sI https://example.com, or open the browser's Network tab, select the request and copy the response headers.",
      },
    ],
  },
  since: "2026-12-05",
});
