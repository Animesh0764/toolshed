import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { CACHEABLE, RETRYABLE, type Row, STATUS } from "./data";

const CLASSES: Record<number, string> = {
  1: "1xx informational",
  2: "2xx success",
  3: "3xx redirection",
  4: "4xx client error",
  5: "5xx server error",
};

function snippets(code: number, name: string, goConst: string) {
  const msg = name.replace(/ \(.*\)$/, "");
  const body = code === 204 || code === 304 || code < 200;
  return {
    express: body ? `res.sendStatus(${code});` : `res.status(${code}).json({ error: ${JSON.stringify(msg)} });`,
    fastapi:
      code >= 400
        ? `raise HTTPException(status_code=${code}, detail=${JSON.stringify(msg)})`
        : `return Response(status_code=${code})`,
    go: goConst
      ? code >= 400
        ? `http.Error(w, http.StatusText(http.${goConst}), http.${goConst})`
        : `w.WriteHeader(http.${goConst})`
      : `w.WriteHeader(${code})`,
    spring: `return ResponseEntity.status(${code}).build();`,
  };
}

function detail(r: Row) {
  const [code, name, spec, goConst, meaning, use] = r;
  return {
    code,
    name,
    class: CLASSES[Math.floor(code / 100)] as string,
    meaning,
    use,
    spec,
    retry: RETRYABLE[code] ?? "no: the same request will fail the same way",
    cacheableByDefault: CACHEABLE.has(code),
    snippets: snippets(code, name, goConst),
  };
}

export default defineTool({
  id: "http-status",
  name: "HTTP Status Codes",
  short: "Look up any HTTP status code: meaning, when to use it, retry and caching rules, snippets.",
  category: "api",
  keywords: [
    "http status codes",
    "http 429",
    "401 vs 403",
    "http status code list",
    "502 bad gateway meaning",
    "422 unprocessable entity",
    "http 304 not modified",
  ],
  aliases: ["status", "http", "httpstatus"],
  runtime: "pure",
  input: z.object({
    query: z
      .string()
      .describe("Status code, class (4xx) or words")
      .meta({ widget: "text", placeholder: "429 · 4xx · rate limit · teapot" }),
  }),
  output: z.object({
    summary: z.string(),
    detail: z
      .object({
        code: z.number(),
        name: z.string(),
        class: z.string(),
        meaning: z.string(),
        use: z.string().describe("When to use it, or what usually causes it"),
        spec: z.string(),
        retry: z.string(),
        cacheableByDefault: z.boolean(),
        snippets: z.object({ express: z.string(), fastapi: z.string(), go: z.string(), spring: z.string() }),
      })
      .optional()
      .describe("The best match"),
    matches: z.array(z.object({ code: z.number(), name: z.string(), meaning: z.string() })),
  }),
  primary: "query",
  async run({ query }) {
    const q = query.trim().toLowerCase();
    if (!q)
      throw new ToolError("empty_input", "Enter a status code or a word to search for.", {
        hint: "For example 404, 5xx or rate limit.",
      });
    let rows: Row[];
    const cls = /^([1-5])xx$/.exec(q);
    if (/^\d{3}$/.test(q)) {
      rows = STATUS.filter((r) => r[0] === Number(q));
      if (!rows.length) {
        const n = Number(q);
        const c = CLASSES[Math.floor(n / 100)];
        if (!c)
          throw new ToolError("not_found", `${q} isn't an HTTP status code.`, { hint: "Status codes run from 100 to 599." });
        return {
          summary: `${q} isn't a registered status code; clients treat it as a generic ${c} (x00).`,
          matches: STATUS.filter((r) => r[0] === Math.floor(n / 100) * 100).map((r) => ({
            code: r[0],
            name: r[1],
            meaning: r[4],
          })),
        };
      }
    } else if (cls) rows = STATUS.filter((r) => Math.floor(r[0] / 100) === Number(cls[1])).sort((a, b) => a[0] - b[0]);
    else {
      const words = q.split(/\s+/);
      const score = (r: Row) => {
        const name = r[1].toLowerCase();
        const text = `${name} ${r[4]} ${r[5]}`.toLowerCase();
        return words.reduce((s, w) => s + (name.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0), 0);
      };
      rows = STATUS.map((r) => [r, score(r)] as const)
        .filter(([, s]) => s > 0)
        .sort((a, b) => b[1] - a[1] || a[0][0] - b[0][0])
        .map(([r]) => r)
        .slice(0, 10);
      if (!rows.length)
        throw new ToolError("not_found", `No status code matches "${query.trim()}".`, {
          hint: "Try a code (404), a class (5xx) or a word from its name (timeout).",
        });
    }
    const top = rows[0] as Row;
    const single = /^\d{3}$/.test(q) || (!cls && rows.length >= 1);
    return {
      summary: cls ? `${rows.length} ${CLASSES[Number(cls[1])]} codes` : `${top[0]} ${top[1]}: ${top[4]}`,
      ...(single ? { detail: detail(top) } : {}),
      matches: rows.map((r) => ({ code: r[0], name: r[1], meaning: r[4] })),
    };
  },
  examples: [
    {
      name: "429",
      input: { query: "429" },
      expect: {
        summary: "429 Too Many Requests: The client sent too many requests in a given time (rate limiting).",
        detail: {
          code: 429,
          name: "Too Many Requests",
          class: "4xx client error",
          meaning: "The client sent too many requests in a given time (rate limiting).",
          use: "Rate limits. Include Retry-After so clients know when to retry.",
          spec: "RFC 6585",
          retry: "yes: after the Retry-After delay, with backoff",
          cacheableByDefault: false,
          snippets: {
            express: 'res.status(429).json({ error: "Too Many Requests" });',
            fastapi: 'raise HTTPException(status_code=429, detail="Too Many Requests")',
            go: "http.Error(w, http.StatusText(http.StatusTooManyRequests), http.StatusTooManyRequests)",
            spring: "return ResponseEntity.status(429).build();",
          },
        },
        matches: [
          { code: 429, name: "Too Many Requests", meaning: "The client sent too many requests in a given time (rate limiting)." },
        ],
      },
    },
    {
      name: "Search: timeout",
      input: { query: "timeout" },
      expect: (o: unknown) => {
        const codes = (o as { matches: { code: number }[] }).matches.map((m) => m.code);
        return codes.includes(504) && codes.includes(408) && codes.includes(524);
      },
    },
    {
      name: "All 3xx",
      input: { query: "3xx" },
      expect: (o: unknown) =>
        (o as { matches: unknown[]; detail?: unknown }).matches.length === 8 && (o as { detail?: unknown }).detail === undefined,
    },
  ],
  related: ["curl-converter", "query-string-parser", "url-encoder", "openapi-to-ts", "webhook-signature-verifier"],
  seo: {
    title: "HTTP Status Codes - meaning, retries and examples",
    description:
      "Every HTTP status code with what it means, when to return it, whether to retry, default cacheability, and Express, FastAPI, Go and Spring snippets.",
    intro:
      "Look up a status code, a whole class such as 4xx, or search by words like 'rate limit'. Each code comes with practical guidance, retry and caching rules, and code to send it.",
    body: `## What this tool does

It covers every code in the IANA HTTP status code registry (RFC 9110 plus the WebDAV, RFC 6585 and other extensions) and the unofficial codes you actually meet in production: nginx's 444 and 499 and Cloudflare's 520–526. For each one you get the meaning, when to use it or what usually causes it, the defining specification, whether a client should retry, whether it's cacheable by default, and snippets for Express, FastAPI, Go's \`net/http\` and Spring.

## Choosing the right code

A few distinctions trip up most APIs:

- **401 vs 403.** 401 means "who are you?": credentials are missing or invalid, and it must carry a \`WWW-Authenticate\` header. 403 means "I know who you are, and no": logging in again won't help.
- **400 vs 422.** 400 is for requests the server can't parse. 422 is for well-formed requests with invalid values, which is why FastAPI and Rails use it for validation errors.
- **404 vs 410.** 410 says the resource existed and is gone for good; search engines drop it faster.
- **301/302 vs 308/307.** Clients may turn a POST into a GET when following 301 and 302. Use 308 (permanent) or 307 (temporary) to keep the method and body, and 303 to deliberately switch to GET after a form submission.
- **502 vs 503 vs 504.** 502 means the proxy got a bad or no response from the app (often a crash). 503 means the service is deliberately unavailable or overloaded. 504 means the app was too slow for the proxy's timeout.

## Retries

Retrying makes sense only when a later attempt can succeed: 408, 429, 503 and gateway errors, with exponential backoff and respect for \`Retry-After\`. For 500, 502 and 504, retry only idempotent requests (GET, PUT, DELETE) or requests with an idempotency key, because the first attempt may have taken effect. Other 4xx errors fail the same way every time.

## Caching

RFC 9110 lets caches store some responses without explicit freshness headers: 200, 203, 204, 206, 300, 301, 308, 404, 405, 410, 414 and 501. That's why a stray 301 can stick in browsers for a long time. Set \`Cache-Control\` explicitly when it matters.

## From the terminal or an agent

\`toolshed status 502\` prints the explanation, and \`toolshed status "rate limit" --json\` returns structured matches. Agents can call it through MCP when they need to pick a status code or explain an error.`,
    faq: [
      {
        q: "What is the difference between 401 and 403?",
        a: "401 Unauthorized means the request isn't authenticated (missing or bad credentials) and the client should log in. 403 Forbidden means the client is authenticated but not allowed to do this, so logging in again won't help.",
      },
      {
        q: "Should validation errors return 400 or 422?",
        a: "Both are common. 422 Unprocessable Content is more precise for requests that parse fine but contain invalid values; reserve 400 for malformed requests. Be consistent across your API.",
      },
      {
        q: "What does 499 mean in nginx logs?",
        a: "The client closed the connection before nginx responded. It's logged by nginx only; usually the user navigated away or the client's timeout was shorter than the backend's response time.",
      },
      {
        q: "Is 418 I'm a teapot a real status code?",
        a: "It began as an April Fools' joke (RFC 2324). RFC 9110 reserves 418 as unused so it can't be reassigned, and some services return it to refuse requests.",
      },
    ],
  },
  since: "2026-12-05",
});
