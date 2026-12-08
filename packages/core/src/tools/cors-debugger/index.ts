import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { first, type HeaderBlock, joined, parseHeaderBlock } from "../../lib/http-headers";

const SIMPLE_METHODS = ["GET", "HEAD", "POST"];
const SAFE_CT = ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"];
/** Fetch spec CORS-safelisted request headers (value rules simplified to the ones that matter in practice). */
function safelisted(name: string, value: string): boolean {
  const n = name.toLowerCase();
  if (["accept", "accept-language", "content-language"].includes(n)) return value.length <= 128;
  if (n === "content-type") return SAFE_CT.includes(value.split(";")[0]?.trim().toLowerCase() ?? "");
  if (n === "range") return /^bytes=\d+-\d*$/.test(value.trim());
  return false;
}
/** Response headers any script may read (CORS-safelisted response headers). */
const SAFE_RESPONSE = [
  "cache-control",
  "content-language",
  "content-length",
  "content-type",
  "expires",
  "last-modified",
  "pragma",
];
/** Headers the browser sets itself; listing them isn't needed (and they can't be set by scripts). */
const FORBIDDEN =
  /^(accept-charset|accept-encoding|access-control-request-.*|connection|content-length|cookie|date|dnt|expect|host|keep-alive|origin|referer|te|trailer|transfer-encoding|upgrade|user-agent|via|sec-.*|proxy-.*)$/i;

const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

function originAllowed(
  acao: string | undefined,
  origin: string,
  credentials: boolean,
  where: string,
  reasons: string[],
): boolean {
  if (!acao) {
    reasons.push(
      `The ${where} has no Access-Control-Allow-Origin header. Add Access-Control-Allow-Origin: ${credentials ? origin : `${origin} (or *)`}.`,
    );
    return false;
  }
  if (acao.includes(",") || acao.split(/\s+/).length > 1) {
    reasons.push(
      `Access-Control-Allow-Origin on the ${where} contains several values (${acao}). It must be exactly one origin or *; check the request's Origin on the server and echo it back.`,
    );
    return false;
  }
  if (acao === "*") {
    if (credentials) {
      reasons.push(
        `The ${where} allows * but the request includes credentials. With credentials, Access-Control-Allow-Origin must be the exact origin ${origin}.`,
      );
      return false;
    }
    return true;
  }
  if (acao.replace(/\/$/, "") !== origin) {
    reasons.push(
      `The ${where} allows ${acao}, but the page's origin is ${origin}.${acao.replace(/\/$/, "") === origin.replace(/\/$/, "") ? "" : acao.toLowerCase() === origin.toLowerCase() ? " Origins are compared exactly." : " Scheme, host and port must all match."}`,
    );
    return false;
  }
  if (acao.endsWith("/")) {
    reasons.push(
      `Access-Control-Allow-Origin on the ${where} has a trailing slash (${acao}); origins never do, so it doesn't match ${origin}.`,
    );
    return false;
  }
  return true;
}

export default defineTool({
  id: "cors-debugger",
  name: "CORS Debugger",
  short: "Find out why a cross-origin request is blocked: preflight, origin, credentials, headers.",
  category: "api",
  keywords: [
    "cors error",
    "cors debugger",
    "blocked by cors policy",
    "access-control-allow-origin",
    "cors preflight",
    "no access-control-allow-origin header",
    "cors credentials",
  ],
  aliases: ["cors"],
  runtime: "pure",
  input: z.object({
    origin: z
      .string()
      .describe("Page origin making the request")
      .meta({ widget: "text", placeholder: "https://app.example.com" }),
    method: z.string().default("GET").describe("Request method").meta({ widget: "text" }),
    requestHeaders: z
      .string()
      .default("")
      .describe("Request headers the code sets (Name: value)")
      .meta({ widget: "textarea", placeholder: "Content-Type: application/json\nAuthorization: Bearer …" }),
    credentials: z.boolean().default(false).describe("Sends cookies/auth (credentials: 'include' / withCredentials)"),
    preflightResponse: z
      .string()
      .default("")
      .describe("OPTIONS (preflight) response headers, if any")
      .meta({ widget: "textarea" }),
    response: z
      .string()
      .describe("Actual response headers")
      .meta({ widget: "textarea", placeholder: "HTTP/2 200\naccess-control-allow-origin: *" }),
    readHeaders: z.array(z.string()).default([]).describe("Response headers your code reads (optional)"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("The browser allows the request and lets the page read the response"),
    preflightRequired: z.boolean(),
    steps: z.array(z.string()),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "origin",
  async run(i) {
    let origin: string;
    try {
      const u = new URL(i.origin.trim());
      origin = u.origin;
      if (origin === "null") throw new Error();
    } catch {
      throw new ToolError("invalid_origin", "Enter the page's origin, such as https://app.example.com.", {
        hint: "An origin is scheme + host + optional port, with no path. Pages opened from file:// have the origin null and can't use credentials.",
      });
    }
    const method = i.method.trim().toUpperCase() || "GET";
    const reqHeaders: [string, string][] = i.requestHeaders
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const c = l.indexOf(":");
        return c > 0 ? [l.slice(0, c).trim(), l.slice(c + 1).trim()] : [l, ""];
      });
    const steps: string[] = [];
    const reasons: string[] = [];
    const warnings: string[] = [];

    const forbidden = reqHeaders.filter(([n]) => FORBIDDEN.test(n));
    if (forbidden.length)
      warnings.push(
        `${forbidden.map(([n]) => n).join(", ")} can't be set by page scripts; the browser controls ${forbidden.length === 1 ? "it" : "them"}.`,
      );
    const custom = reqHeaders.filter(([n, v]) => !FORBIDDEN.test(n) && !safelisted(n, v));
    const preflightRequired = !SIMPLE_METHODS.includes(method) || custom.length > 0;
    if (preflightRequired) {
      const why = [
        !SIMPLE_METHODS.includes(method) ? `the method is ${method}` : "",
        custom.length
          ? `of ${custom.map(([n, v]) => (n.toLowerCase() === "content-type" ? `Content-Type: ${v}` : n)).join(", ")}`
          : "",
      ].filter(Boolean);
      steps.push(`A preflight OPTIONS request is needed because ${why.join(" and because ")}.`);
      if (!i.preflightResponse.trim()) {
        reasons.push(
          "Paste the OPTIONS response headers to check the preflight (DevTools shows it as a separate request, sometimes hidden behind the 'preflight' filter).",
        );
      } else {
        const p: HeaderBlock = parseHeaderBlock(i.preflightResponse, "preflight response");
        let ok = true;
        if (p.status !== null && (p.status < 200 || p.status > 299)) {
          reasons.push(
            `The preflight returned ${p.status}. It must be 2xx: make sure OPTIONS isn't blocked by auth, a 404 route or a redirect.`,
          );
          ok = false;
        }
        ok = originAllowed(first(p, "access-control-allow-origin"), origin, i.credentials, "preflight response", reasons) && ok;
        if (i.credentials && first(p, "access-control-allow-credentials") !== "true") {
          reasons.push("The preflight is missing Access-Control-Allow-Credentials: true, which credentialed requests need.");
          ok = false;
        }
        const methods = list(joined(p, "access-control-allow-methods")).map((m) => m.toUpperCase());
        if (!SIMPLE_METHODS.includes(method) && !methods.includes(method) && !(methods.includes("*") && !i.credentials)) {
          reasons.push(
            `The preflight's Access-Control-Allow-Methods (${methods.join(", ") || "missing"}) doesn't include ${method}.${methods.includes("*") ? " * doesn't count for credentialed requests." : ""}`,
          );
          ok = false;
        }
        const allowed = list(joined(p, "access-control-allow-headers")).map((h) => h.toLowerCase());
        const wildcard = allowed.includes("*") && !i.credentials;
        const missing = custom.filter(
          ([n]) => !allowed.includes(n.toLowerCase()) && !(wildcard && n.toLowerCase() !== "authorization"),
        );
        if (missing.length) {
          reasons.push(
            `The preflight's Access-Control-Allow-Headers (${allowed.join(", ") || "missing"}) doesn't include ${missing.map(([n]) => n).join(", ")}.${allowed.includes("*") && missing.some(([n]) => n.toLowerCase() === "authorization") ? " The * wildcard never covers Authorization; list it explicitly." : ""}`,
          );
          ok = false;
        }
        const maxAge = first(p, "access-control-max-age");
        if (ok)
          steps.push(
            `The preflight passes${maxAge ? `, and the browser may cache it for ${maxAge} s (Chrome caps this at 2 hours)` : "; without Access-Control-Max-Age it's repeated before most requests (Chrome caches it for 5 s)"}.`,
          );
      }
    } else steps.push(`No preflight: ${method} with only safelisted headers is a "simple" request, sent directly.`);

    const r = parseHeaderBlock(i.response, "response");
    if (r.status !== null && r.status >= 300 && r.status < 400)
      warnings.push(
        `The response is a ${r.status} redirect. Redirects of preflighted requests fail in many browsers, and the redirect target needs its own CORS headers.`,
      );
    let readable = originAllowed(first(r, "access-control-allow-origin"), origin, i.credentials, "response", reasons);
    if (i.credentials && first(r, "access-control-allow-credentials") !== "true") {
      reasons.push(
        "The response is missing Access-Control-Allow-Credentials: true, so the page can't read a credentialed response.",
      );
      readable = false;
    }
    if (readable) steps.push("The page can read the response body and safelisted headers.");
    if (r.status !== null && r.status >= 400)
      warnings.push(
        `The response status is ${r.status}. CORS headers must be on error responses too, or the page sees a CORS error instead of the real error.`,
      );

    const exposed = list(joined(r, "access-control-expose-headers")).map((h) => h.toLowerCase());
    for (const h of i.readHeaders) {
      const n = h.trim().toLowerCase();
      if (!n || SAFE_RESPONSE.includes(n)) continue;
      if (!exposed.includes(n) && !(exposed.includes("*") && !i.credentials))
        reasons.push(
          `Your code reads ${h} but the response doesn't list it in Access-Control-Expose-Headers, so response.headers.get() returns null.`,
        );
    }
    const vary = first(r, "vary") ?? "";
    if (first(r, "access-control-allow-origin") && first(r, "access-control-allow-origin") !== "*" && !/origin/i.test(vary))
      warnings.push(
        "The response echoes a specific origin but doesn't send Vary: Origin, so a CDN may serve it to a different origin.",
      );

    const valid = reasons.length === 0;
    return {
      summary: valid
        ? `Allowed: ${method} from ${origin}${preflightRequired ? " (with preflight)" : ""}`
        : `Blocked: ${reasons[0]}`,
      valid,
      preflightRequired,
      steps,
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "JSON POST with a token",
      input: {
        origin: "https://app.example.com",
        method: "POST",
        requestHeaders: "Content-Type: application/json\nAuthorization: Bearer abc",
        preflightResponse:
          "HTTP/1.1 204 No Content\nAccess-Control-Allow-Origin: https://app.example.com\nAccess-Control-Allow-Methods: GET, POST\nAccess-Control-Allow-Headers: *",
        response: "HTTP/1.1 200 OK\nAccess-Control-Allow-Origin: https://app.example.com\nVary: Origin",
      },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; preflightRequired: boolean; reasons: string[] };
        return !out.valid && out.preflightRequired && /never covers Authorization/.test(out.reasons[0] ?? "");
      },
    },
    {
      name: "Cookies with a wildcard origin",
      input: {
        origin: "https://shop.example",
        credentials: true,
        response: "HTTP/2 200\naccess-control-allow-origin: *\naccess-control-allow-credentials: true",
      },
      expect: (o: unknown) =>
        /must be the exact origin https:\/\/shop.example/.test((o as { reasons: string[] }).reasons[0] ?? ""),
    },
    {
      name: "Allowed simple GET",
      input: {
        origin: "http://localhost:5173",
        response: "HTTP/1.1 200 OK\nAccess-Control-Allow-Origin: *\nContent-Type: application/json",
      },
      expect: {
        summary: "Allowed: GET from http://localhost:5173",
        valid: true,
        preflightRequired: false,
        steps: [
          'No preflight: GET with only safelisted headers is a "simple" request, sent directly.',
          "The page can read the response body and safelisted headers.",
        ],
        reasons: [],
        warnings: [],
      },
    },
  ],
  related: ["http-headers-analyzer", "http-status", "curl-converter", "user-agent-parser"],
  references: [
    { label: "Fetch Standard: CORS protocol", url: "https://fetch.spec.whatwg.org/#http-cors-protocol" },
    { label: "MDN: Cross-Origin Resource Sharing", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS" },
  ],
  seo: {
    title: "CORS Debugger - why is my request blocked?",
    description:
      "Paste request and response headers to see exactly why the browser blocks a cross-origin request: preflight, origin, credentials, allowed methods and headers.",
    intro:
      "Enter your page's origin, the request your code makes and the headers the server sent back. The debugger walks through the browser's CORS checks and tells you which header to change.",
    body: `## What this tool does

"Blocked by CORS policy" messages tell you that something failed, rarely what. This tool replays the browser's CORS algorithm from the Fetch standard with your actual values and reports each step: whether a preflight is needed and why, whether the preflight passes, whether the page may read the response, and which exposed headers your code can access.

## The checks

1. **Preflight or not.** Only GET, HEAD and POST with CORS-safelisted headers are sent directly. \`Content-Type: application/json\`, \`Authorization\` or any custom header (\`X-Request-Id\`) triggers an OPTIONS preflight, the most common surprise.
2. **Preflight response.** It must be 2xx (not a 401 from an auth middleware, a 404 because no OPTIONS route exists, or a redirect), allow the origin, list the method in \`Access-Control-Allow-Methods\`, and list every non-safelisted header in \`Access-Control-Allow-Headers\`.
3. **Origin.** \`Access-Control-Allow-Origin\` must be exactly one origin or \`*\`: no lists, no trailing slash, and scheme, host and port must all match (\`http://localhost:3000\` isn't \`http://localhost:5173\`).
4. **Credentials.** With cookies or \`credentials: "include"\`, \`*\` is not allowed anywhere: the origin, methods and headers must be explicit and \`Access-Control-Allow-Credentials: true\` must be present on both responses.
5. **Exposed headers.** Your script can only read safelisted response headers unless the server lists the others in \`Access-Control-Expose-Headers\`.

## Gotchas it catches

The \`*\` in \`Access-Control-Allow-Headers\` never covers \`Authorization\`; error responses (4xx/5xx) without CORS headers show up as CORS errors and hide the real status; redirects break preflighted requests; a specific origin without \`Vary: Origin\` lets CDNs serve the wrong response; and headers like \`Cookie\` or \`Origin\` can't be set from JavaScript at all.

## Where to get the inputs

Open DevTools → Network, find the failing request and its OPTIONS preflight, and copy the response headers of each. The origin is the address bar's scheme, host and port.

## Privacy

Request headers often include tokens and cookies. The analysis runs entirely in your browser.`,
    faq: [
      {
        q: "Why does my POST send an OPTIONS request first?",
        a: "Because of a non-safelisted header, usually Content-Type: application/json or Authorization. The browser asks the server's permission with a preflight before sending the real request.",
      },
      {
        q: "Can I use Access-Control-Allow-Origin: * with cookies?",
        a: "No. Credentialed requests require the exact origin in Access-Control-Allow-Origin plus Access-Control-Allow-Credentials: true. Echo the request's Origin after checking it against an allow-list.",
      },
      {
        q: "Why can't my code read a response header?",
        a: "Only a few headers (Content-Type, Cache-Control and similar) are readable cross-origin. The server must list others, like X-Request-Id, in Access-Control-Expose-Headers.",
      },
    ],
  },
  since: "2026-12-05",
});
