import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { toAxios, toFetch, toGo, toHttp, toPython } from "./generate";
import { parseCurl } from "./parse";

const TARGETS = { fetch: toFetch, axios: toAxios, python: toPython, go: toGo, http: toHttp } as const;

export default defineTool({
  id: "curl-converter",
  name: "curl to Code Converter",
  short: "Convert curl commands to fetch, axios, Python requests, Go net/http or a raw HTTP request.",
  category: "backend",
  keywords: [
    "curl to fetch",
    "curl to python",
    "curl to go",
    "curl converter",
    "curl to axios",
    "convert curl to code",
    "copy as curl",
  ],
  aliases: ["curl", "curl2code", "curl-to-fetch"],
  runtime: "pure",
  input: z.object({
    command: z.string().describe("curl command (e.g. from devtools: Copy as cURL)").meta({
      widget: "code",
      lang: "shell",
      placeholder: "curl -X POST https://api.example.com/v1/orders -H 'Content-Type: application/json' -d '{\"sku\":\"A-1\"}'",
    }),
    target: z.enum(["fetch", "axios", "python", "go", "http"]).default("fetch").describe("Convert to"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    request: z.object({ method: z.string(), url: z.string(), headers: z.number(), body: z.string() }),
    warnings: z.array(z.string()),
  }),
  primary: "command",
  async run({ command, target }) {
    if (!command.trim())
      throw new ToolError("empty_input", "Paste a curl command.", {
        hint: "In browser devtools, right-click a request → Copy → Copy as cURL.",
      });
    const { shellWords } = await import("../../lib/shell");
    const cmds = shellWords(command);
    const cmd = cmds.find((c) => c.includes("curl")) ?? cmds[0] ?? [];
    const r = parseCurl([...cmd]);
    const warnings = [...r.warnings];
    if (cmds.filter((c) => c.includes("curl")).length > 1)
      warnings.push("Several curl commands found; only the first was converted.");
    if (r.headers.some(([k, v]) => /^(authorization|cookie|x-api-key)$/i.test(k) && v.length > 8))
      warnings.push(
        "The request includes credentials (Authorization, Cookie or API key). Move them to environment variables before committing the code.",
      );
    return {
      summary: `${r.method} ${r.url} → ${target}`,
      result: TARGETS[target](r),
      request: { method: r.method, url: r.url, headers: r.headers.length, body: r.bodyKind },
      warnings,
    };
  },
  examples: [
    {
      name: "POST JSON with a bearer token",
      input: {
        command: `curl -X POST 'https://api.example.com/v1/orders' \\\n  -H 'Authorization: Bearer $TOKEN' \\\n  -H 'Content-Type: application/json' \\\n  --data-raw '{"sku":"A-1","qty":2,"gift":false}'`,
      },
      expect: {
        summary: "POST https://api.example.com/v1/orders → fetch",
        result:
          'const res = await fetch("https://api.example.com/v1/orders", {\n  method: "POST",\n  headers: {\n    Authorization: "Bearer $TOKEN",\n    "Content-Type": "application/json",\n  },\n  body: JSON.stringify({\n    sku: "A-1",\n    qty: 2,\n    gift: false,\n  }),\n});\nconst text = await res.text();',
        request: { method: "POST", url: "https://api.example.com/v1/orders", headers: 2, body: "json" },
        warnings: [
          "The request includes credentials (Authorization, Cookie or API key). Move them to environment variables before committing the code.",
        ],
      },
    },
    {
      name: "Form post to Python",
      input: {
        command: "curl -sSL -u admin:s3cret -d 'name=Asha Rao' -d 'role=admin' https://intranet.example/users",
        target: "python",
      },
      expect: {
        summary: "POST https://intranet.example/users → python",
        result:
          'import requests\n\nresponse = requests.post(\n    "https://intranet.example/users",\n    headers={\n        "Content-Type": "application/x-www-form-urlencoded",\n    },\n    data="name=Asha Rao&role=admin",\n    auth=("admin", "s3cret"),\n    timeout=30,\n)\nprint(response.status_code, response.text)',
        request: { method: "POST", url: "https://intranet.example/users", headers: 1, body: "form-urlencoded" },
        warnings: [],
      },
    },
    {
      name: "Upload a file in Go",
      input: { command: "curl -F 'file=@report.pdf' -F 'note=Q4' --max-time 20 https://files.example/upload", target: "go" },
      expect: (o: unknown) => {
        const out = o as { result: string };
        return (
          out.result.includes('w.CreateFormFile("file", "report.pdf")') && out.result.includes("Timeout:       20 * time.Second")
        );
      },
    },
  ],
  related: ["http-status", "query-string-parser", "url-encoder", "json-formatter", "base64"],
  seo: {
    title: "curl to Code - fetch, axios, Python, Go converter",
    description:
      "Convert curl commands, such as devtools' Copy as cURL, into JavaScript fetch, axios, Python requests or Go net/http code, or a raw HTTP request.",
    intro:
      "Paste a curl command and get the same request as fetch, axios, Python requests or Go code. Headers, JSON and form bodies, file uploads, basic auth and timeouts are carried over.",
    body: `## What this tool does

API docs and browser devtools ("Copy as cURL") hand you requests as curl commands; your code needs them in a language. This tool reads the command the way your shell would (quotes, escapes, \`\\\` line continuations, bundled flags like \`-sSL\`) and writes equivalent code for:

- **JavaScript fetch** (browsers, Node 18+, Deno, Bun)
- **axios**
- **Python requests**
- **Go \`net/http\`**
- a raw **HTTP/1.1 request**, useful for reading exactly what curl sends

## What's converted

- the method (\`-X\`, or POST when there's a body, HEAD for \`-I\`)
- headers (\`-H\`), user agent (\`-A\`), referer (\`-e\`), cookies (\`-b name=value\`), bearer tokens (\`--oauth2-bearer\`)
- bodies: \`-d\`/\`--data\`, \`--data-raw\`, \`--data-binary\`, \`--data-urlencode\` and \`--json\`; JSON bodies become real objects (\`JSON.stringify({...})\`, Python \`json=\`); form bodies become \`URLSearchParams\` or a dict when that sends exactly the same bytes, and stay a raw string otherwise, because curl sends \`-d\` data without encoding it
- multipart uploads (\`-F name=@file\`) as \`FormData\`, \`files=\` or \`mime/multipart\`
- basic auth (\`-u\`), timeouts (\`-m\`), \`-G\` (data in the query string), \`-L\` and \`-k\`

## Behavior differences to know

curl doesn't follow redirects unless you pass \`-L\`, but most HTTP clients do by default. The Python, axios and Go output disables redirects when \`-L\` is missing, so behavior matches. \`-k\` (skip TLS verification) is kept only where the client supports it, with a comment, and flagged: don't ship it. Flags without an equivalent (proxies, client certificates, cookie jars) are listed as warnings instead of being dropped silently.

## Tested against real curl

The test suite starts a local HTTP server, sends each sample command with the real \`curl\` binary, runs the generated fetch code against the same server, and checks that the method, path, query string, headers and body are identical. The Go output is checked with \`gofmt\` and \`go vet\`, and the Python output is compiled.

## Secrets

Commands copied from devtools include your cookies and authorization headers. Conversion happens in your browser, and the tool reminds you to move credentials into environment variables before committing the code.`,
    faq: [
      {
        q: "How do I copy a request as curl?",
        a: "In Chrome, Edge or Firefox devtools, open the Network tab, right-click the request and choose Copy → Copy as cURL (bash). Paste it here.",
      },
      {
        q: "Why does the Python code set allow_redirects=False?",
        a: "Your curl command doesn't use -L, so curl wouldn't follow redirects. requests follows them by default; the flag keeps the behavior identical. Remove it if you want redirects followed.",
      },
      {
        q: "Does it support --data-urlencode and -G?",
        a: "Yes. --data-urlencode values are percent-encoded like curl does, and with -G the data is appended to the URL's query string instead of being sent as a body.",
      },
    ],
  },
  since: "2026-12-05",
});
