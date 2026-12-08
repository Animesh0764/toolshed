import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { SAMPLE_HAR } from "./sample";

interface HarHeader {
  name: string;
  value: string;
}
interface HarEntry {
  startedDateTime?: string;
  time?: number;
  request?: { method?: string; url?: string; headers?: HarHeader[]; cookies?: unknown[]; postData?: { text?: string } };
  response?: {
    status?: number;
    statusText?: string;
    headers?: HarHeader[];
    content?: { size?: number; mimeType?: string };
    bodySize?: number;
    _transferSize?: number;
  };
  timings?: Record<string, number>;
  _resourceType?: string;
}

const SECRET_HEADERS = /^(authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token|proxy-authorization|x-csrf-token)$/i;
const SECRET_PARAMS = /[?&](access_token|token|api_key|apikey|key|secret|password|sig|signature|code)=/i;

function kind(e: HarEntry): string {
  if (e._resourceType) return e._resourceType;
  const m = (e.response?.content?.mimeType ?? "").toLowerCase();
  if (m.includes("json")) return "json";
  if (m.includes("html")) return "document";
  if (m.includes("javascript")) return "script";
  if (m.includes("css")) return "stylesheet";
  if (m.startsWith("image/")) return "image";
  if (m.includes("font")) return "font";
  return m.split(";")[0] || "other";
}

const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
const fmtMs = (n: number) => (n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(2)} s`);

export default defineTool({
  id: "har-viewer",
  name: "HAR File Viewer",
  short: "Summarize a HAR file: slow, large and failed requests, domains, timings and leaked tokens.",
  category: "api",
  keywords: [
    "har viewer",
    "har file analyzer",
    "har analyzer online",
    "open har file",
    "network waterfall",
    "analyze har",
    "chrome har",
  ],
  aliases: ["har"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    har: z.string().describe("HAR file contents (JSON)").meta({ widget: "code", lang: "json" }),
    filter: z.string().default("").describe("Only requests whose URL contains").meta({ widget: "text" }),
  }),
  output: z.object({
    summary: z.string(),
    totals: z.object({ requests: z.number(), failed: z.number(), transferred: z.string(), duration: z.string() }),
    requests: z.array(
      z.object({
        method: z.string(),
        status: z.number(),
        url: z.string(),
        type: z.string(),
        size: z.string(),
        time: z.string(),
        wait: z.string(),
      }),
    ),
    slowest: z.array(z.string()),
    byDomain: z.array(z.object({ domain: z.string(), requests: z.number(), size: z.string(), time: z.string() })),
    byType: z.array(z.object({ type: z.string(), requests: z.number(), size: z.string() })),
    warnings: z.array(z.string()),
  }),
  primary: "har",
  async run({ har, filter }) {
    if (!har.trim())
      throw new ToolError("empty_input", "Paste a HAR file.", {
        hint: "In Chrome DevTools: Network tab → right-click → Save all as HAR. Firefox and Safari have the same option.",
      });
    let doc: { log?: { entries?: HarEntry[]; creator?: { name?: string } } };
    try {
      doc = JSON.parse(har);
    } catch {
      throw new ToolError("bad_json", "That isn't valid JSON, so it can't be a HAR file.", {
        hint: 'HAR files are JSON with a top-level "log" object. Make sure the whole file was pasted.',
      });
    }
    const all = doc.log?.entries;
    if (!Array.isArray(all))
      throw new ToolError("not_har", "No log.entries array found; this doesn't look like a HAR file.", {
        hint: 'Export it from the browser\'s Network panel with "Save all as HAR".',
      });
    const entries = filter ? all.filter((e) => (e.request?.url ?? "").includes(filter)) : all;
    const warnings: string[] = [];

    const secretHeaders = new Set<string>();
    let secretUrls = 0;
    let bodies = 0;
    const rows = entries.map((e) => {
      for (const h of [...(e.request?.headers ?? []), ...(e.response?.headers ?? [])])
        if (SECRET_HEADERS.test(h.name) && h.value) secretHeaders.add(h.name.toLowerCase());
      if (SECRET_PARAMS.test(e.request?.url ?? "")) secretUrls++;
      if (e.request?.postData?.text) bodies++;
      const size =
        Math.max(0, e.response?._transferSize ?? -1) ||
        Math.max(0, e.response?.bodySize ?? 0) ||
        Math.max(0, e.response?.content?.size ?? 0);
      const time = Math.max(0, e.time ?? 0);
      return { e, size, time, wait: Math.max(0, e.timings?.wait ?? 0), start: Date.parse(e.startedDateTime ?? "") };
    });
    if (secretHeaders.size)
      warnings.push(`Contains credentials in headers (${[...secretHeaders].sort().join(", ")}). Redact before sharing this HAR.`);
    if (secretUrls) warnings.push(`${secretUrls} URL${secretUrls === 1 ? "" : "s"} carry token-like query parameters.`);
    if (bodies)
      warnings.push(
        `${bodies} request${bodies === 1 ? "" : "s"} include a body (form data or JSON), which may hold personal data.`,
      );
    if (filter && !entries.length) warnings.push(`No request URL contains "${filter}".`);

    const host = (u: string) => {
      try {
        return new URL(u).host;
      } catch {
        return "(invalid URL)";
      }
    };
    const failed = rows.filter((r) => (r.e.response?.status ?? 0) >= 400 || (r.e.response?.status ?? 0) === 0);
    const starts = rows.map((r) => r.start).filter(Number.isFinite);
    const ends = rows.map((r) => r.start + r.time).filter(Number.isFinite);
    const duration = starts.length ? Math.max(...ends) - Math.min(...starts) : rows.reduce((a, r) => a + r.time, 0);
    const total = rows.reduce((a, r) => a + r.size, 0);

    const group = <K extends string>(key: (r: (typeof rows)[number]) => K) => {
      const m = new Map<K, { n: number; size: number; time: number }>();
      for (const r of rows) {
        const g = m.get(key(r)) ?? { n: 0, size: 0, time: 0 };
        g.n++;
        g.size += r.size;
        g.time += r.time;
        m.set(key(r), g);
      }
      return [...m].sort((a, b) => b[1].size - a[1].size || b[1].n - a[1].n);
    };
    const short = (u: string) => (u.length > 90 ? `${u.slice(0, 87)}…` : u);
    const slowest = [...rows]
      .sort((a, b) => b.time - a.time)
      .slice(0, 5)
      .map(
        (r) =>
          `${fmtMs(r.time)} · ${r.e.request?.method ?? "GET"} ${short(r.e.request?.url ?? "")}${r.wait > r.time * 0.6 && r.time > 200 ? " (mostly server wait)" : ""}`,
      );
    const status4 = failed.filter((r) => (r.e.response?.status ?? 0) >= 400).length;
    const blocked = failed.length - status4;
    return {
      summary: `${rows.length} request${rows.length === 1 ? "" : "s"} · ${fmtBytes(total)} · ${fmtMs(duration)}${failed.length ? ` · ${status4 ? `${status4} failed` : ""}${status4 && blocked ? ", " : ""}${blocked ? `${blocked} blocked or cancelled` : ""}` : ""}`,
      totals: { requests: rows.length, failed: failed.length, transferred: fmtBytes(total), duration: fmtMs(duration) },
      requests: rows.map((r) => ({
        method: r.e.request?.method ?? "GET",
        status: r.e.response?.status ?? 0,
        url: short(r.e.request?.url ?? ""),
        type: kind(r.e),
        size: fmtBytes(r.size),
        time: fmtMs(r.time),
        wait: fmtMs(r.wait),
      })),
      slowest,
      byDomain: group((r) => host(r.e.request?.url ?? "")).map(([domain, g]) => ({
        domain,
        requests: g.n,
        size: fmtBytes(g.size),
        time: fmtMs(g.time),
      })),
      byType: group((r) => kind(r.e)).map(([type, g]) => ({ type, requests: g.n, size: fmtBytes(g.size) })),
      warnings,
    };
  },
  examples: [
    {
      name: "Page load with an API error",
      input: { har: SAMPLE_HAR },
      expect: (o: unknown) => {
        const out = o as { summary: string; slowest: string[]; warnings: string[] };
        return (
          out.summary === "5 requests · 58.1 KB · 1.42 s · 1 failed" &&
          out.slowest[0]?.startsWith("820 ms · POST https://api.example.com/v1/search (mostly server wait)") === true &&
          out.warnings.length === 2
        );
      },
    },
    {
      name: "Only API calls",
      input: { har: SAMPLE_HAR, filter: "api.example.com" },
      expect: (o: unknown) => (o as { totals: { requests: number } }).totals.requests === 2,
    },
  ],
  related: ["http-headers-analyzer", "curl-converter", "json-formatter", "cors-debugger"],
  seo: {
    title: "HAR File Viewer - find slow, large and failed requests",
    description:
      "Open a HAR file to see every request with status, size and timing, the slowest calls, totals by domain and type, and warnings for leaked tokens and cookies.",
    intro:
      "Paste a HAR export from your browser's Network panel to find slow, large and failed requests and check it for credentials before you share it. Everything stays in your browser.",
    body: `## What this tool does

A HAR (HTTP Archive) file is the browser's record of every network request on a page: URL, method, headers, status, sizes and a timing breakdown. They're what support teams ask for when something is slow or broken, but they're large JSON files that are hard to read by hand. This viewer summarizes one:

- **Totals**: number of requests, failed or blocked requests, bytes transferred and the wall-clock span from first request to last response.
- **Every request** with method, status, type, transferred size, total time and **wait** (time to first byte, the server's share).
- **Slowest requests**, marked when most of the time was server wait rather than download, which tells you whether to look at the backend or the payload.
- **By domain** and **by type**, sorted by size, to spot heavy third parties, oversized images or too many scripts.
- A **URL filter** to focus on one API or host.

Sizes use the bytes actually transferred when the browser recorded them (\`_transferSize\` in Chrome), otherwise the body size.

## Check before you share

HAR files contain everything: **Authorization** headers, **cookies** (often session cookies that log someone in as you), API keys, tokens in URLs, and form bodies. The tool lists which credential headers appear, counts URLs with token-like parameters such as \`access_token\` or \`sig\`, and counts requests that carry a body, so you know what to redact before attaching the file to a ticket. Because it can hold secrets, the tool never echoes the file in errors and doesn't put it in share links.

## Exporting a HAR

In Chrome or Edge, open DevTools, go to the **Network** tab, reproduce the problem, then right-click any request and choose **Save all as HAR**. Firefox has the same under the gear menu, and Safari under **Export**. Enable "Preserve log" first if the page navigates.`,
    faq: [
      {
        q: "Is it safe to upload a HAR file here?",
        a: "Nothing is uploaded: the file is parsed in your browser. HAR files do contain cookies and tokens, so redact them before sending the file to anyone else.",
      },
      {
        q: "What does wait time mean in a HAR?",
        a: "It's the time between sending the request and receiving the first byte of the response, mostly server processing. High wait points to the backend; high receive time points to payload size.",
      },
      {
        q: "Why do some requests show status 0?",
        a: "The request didn't complete: it was blocked (by an extension, CORS or mixed content), cancelled by navigation, or failed at the network level.",
      },
    ],
  },
  since: "2026-12-05",
});
