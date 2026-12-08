import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const TRACKING =
  /^(utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|_ga|_gl|igshid|yclid|twclid|ttclid|li_fat_id|_hsenc|_hsmi|mkt_tok|oly_anon_id|oly_enc_id|vero_id|rb_clickid)$/i;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

type Json = string | Json[] | { [k: string]: Json };

function decode(s: string, plus: boolean): string {
  const t = plus ? s.replace(/\+/g, " ") : s;
  try {
    return decodeURIComponent(t);
  } catch {
    return t.replace(/%([0-9A-Fa-f]{2})/g, (m, h) => {
      const c = Number.parseInt(h, 16);
      return c < 0x80 ? String.fromCharCode(c) : m;
    });
  }
}

/** Parse "a[b][]" into ["a", "b", ""]. */
function keyPath(key: string): string[] {
  const m = /^([^[\]]*)((?:\[[^[\]]*\])*)$/.exec(key);
  if (!m?.[2]) return [key];
  return [m[1] as string, ...[...(m[2] as string).matchAll(/\[([^[\]]*)\]/g)].map((x) => x[1] as string)];
}

function assign(root: Record<string, Json>, path: string[], value: string, warn: (w: string) => void) {
  if (path.some((p) => UNSAFE_KEYS.has(p))) {
    warn(`Ignored "${path.join("][")}": __proto__ / constructor keys are a prototype-pollution vector in qs-style parsers.`);
    return;
  }
  let cur: Json = root;
  for (let i = 0; i < path.length; i++) {
    const k = path[i] as string;
    const isLast = i === path.length - 1;
    const nextIsIndex = !isLast && /^\d*$/.test(path[i + 1] as string);
    if (Array.isArray(cur)) {
      const idx = k === "" ? cur.length : Number(k);
      if (isLast) cur[idx] = value;
      else {
        cur[idx] ??= nextIsIndex ? [] : {};
        cur = cur[idx] as Json;
      }
      continue;
    }
    const obj = cur as Record<string, Json>;
    if (isLast) {
      const prev = obj[k];
      if (prev === undefined) obj[k] = value;
      else if (Array.isArray(prev)) prev.push(value);
      else if (typeof prev === "string") obj[k] = [prev, value];
      else warn(`"${k}" is used both as a value and as an object; the value was dropped.`);
    } else {
      if (obj[k] === undefined || typeof obj[k] === "string") obj[k] = nextIsIndex ? [] : {};
      cur = obj[k] as Json;
    }
  }
}

function build(value: unknown, format: "repeat" | "brackets" | "comma" | "index", plus: boolean): string {
  const enc = (s: string) => {
    const e = encodeURIComponent(s);
    return plus ? e.replace(/%20/g, "+") : e;
  };
  const pairs: string[] = [];
  const walk = (v: unknown, prefix: string) => {
    if (v === null || v === undefined) {
      pairs.push(`${enc(prefix)}=`);
    } else if (Array.isArray(v)) {
      if (format === "comma" && v.every((x) => typeof x !== "object" || x === null))
        pairs.push(`${enc(prefix)}=${v.map((x) => enc(String(x ?? ""))).join(",")}`);
      else
        v.forEach((x, i) => {
          walk(
            x,
            format === "repeat"
              ? prefix
              : format === "brackets" && (typeof x !== "object" || x === null)
                ? `${prefix}[]`
                : `${prefix}[${i}]`,
          );
        });
    } else if (typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, prefix ? `${prefix}[${k}]` : k);
    } else pairs.push(`${enc(prefix)}=${enc(String(v))}`);
  };
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new ToolError("invalid_input", "To build a query string, give a JSON object.", {
      hint: 'For example {"q": "shoes", "page": 2}.',
    });
  walk(value, "");
  // Keep brackets readable: encodeURIComponent escapes them, which servers accept but humans don't like.
  return pairs.join("&").replace(/%5B/gi, "[").replace(/%5D/gi, "]");
}

export default defineTool({
  id: "query-string-parser",
  name: "Query String Parser & Builder",
  short: "Parse URL query strings into a table and nested JSON, or build a query string from JSON.",
  category: "api",
  keywords: [
    "query string parser",
    "parse url parameters",
    "url query to json",
    "json to query string",
    "remove utm parameters",
    "qs parse nested",
    "urlsearchparams",
  ],
  aliases: ["qs", "query", "params", "urlparams"],
  runtime: "pure",
  input: z.object({
    text: z.string().describe("URL, query string, or JSON object to build from").meta({
      widget: "textarea",
      placeholder: "https://shop.example/search?q=running+shoes&size[]=9&size[]=10&utm_source=mail",
    }),
    arrayFormat: z
      .enum(["repeat", "brackets", "comma", "index"])
      .default("brackets")
      .describe("Array style when building (a=1&a=2, a[]=1, a=1,2, a[0]=1)"),
    plusAsSpace: z.boolean().default(true).describe("+ means space (form encoding)"),
    stripTracking: z.boolean().default(true).describe("Show a clean URL without tracking parameters"),
  }),
  output: z.object({
    summary: z.string(),
    mode: z.enum(["parse", "build"]),
    result: z.string().describe("Parsed JSON, or the built query string"),
    params: z.array(z.object({ key: z.string(), value: z.string() })),
    cleanUrl: z.string().nullable(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, arrayFormat, plusAsSpace, stripTracking }) {
    const t = text.trim();
    if (!t)
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste a URL, a query string (a=1&b=2) or a JSON object to build one.",
      });
    const warnings: string[] = [];

    if (t.startsWith("{")) {
      let value: unknown;
      try {
        value = JSON.parse(t);
      } catch {
        throw new ToolError("parse_error", "The input starts with { but isn't valid JSON.", {
          hint: "Paste a JSON object to build a query string.",
        });
      }
      const qs = build(value, arrayFormat, plusAsSpace);
      return {
        summary: `Built a query string with ${qs ? qs.split("&").length : 0} parameters (${arrayFormat} arrays)`,
        mode: "build" as const,
        result: qs,
        params: [],
        cleanUrl: null,
        warnings,
      };
    }

    let base = "";
    let query = t;
    let hash = "";
    const qIndex = t.indexOf("?");
    if (/^[a-z][a-z0-9+.-]*:/i.test(t) || qIndex > 0) {
      base = qIndex >= 0 ? t.slice(0, qIndex) : t;
      query = qIndex >= 0 ? t.slice(qIndex + 1) : "";
    } else if (t.startsWith("?")) query = t.slice(1);
    const h = query.indexOf("#");
    if (h >= 0) {
      hash = query.slice(h);
      query = query.slice(0, h);
    }
    if (!query)
      throw new ToolError("no_query", "There's no query string in this URL.", {
        hint: "The query is the part after ?, like ?q=shoes&page=2.",
      });

    const params: { key: string; value: string }[] = [];
    const root: Record<string, Json> = {};
    const seen = new Map<string, number>();
    const kept: string[] = [];
    const tracking: string[] = [];
    for (const part of query.split("&")) {
      if (!part) continue;
      const eq = part.indexOf("=");
      const rawK = eq >= 0 ? part.slice(0, eq) : part;
      const rawV = eq >= 0 ? part.slice(eq + 1) : "";
      const key = decode(rawK, plusAsSpace);
      const value = decode(rawV, plusAsSpace);
      params.push({ key, value });
      seen.set(key, (seen.get(key) ?? 0) + 1);
      if (TRACKING.test(key)) tracking.push(key);
      else kept.push(part);
      const values = arrayFormat === "comma" && value.includes(",") ? value.split(",") : [value];
      for (const v of values) assign(root, keyPath(key), v, (w) => warnings.push(w));
      if (/%(?![0-9A-Fa-f]{2})/.test(rawV) || /%(?![0-9A-Fa-f]{2})/.test(rawK))
        warnings.push(`"${rawK}" has a % that isn't a valid escape; it was kept as is.`);
      if (/%25[0-9A-Fa-f]{2}/i.test(rawV)) warnings.push(`The value of "${key}" looks double-encoded (%25XX).`);
    }
    const dupes = [...seen].filter(([k, n]) => n > 1 && !k.endsWith("[]")).map(([k]) => k);
    if (dupes.length)
      warnings.push(
        `Repeated keys: ${dupes.join(", ")}. Frameworks disagree: PHP and Express-without-qs keep the last value, URLSearchParams.get() returns the first, qs and Rack build an array.`,
      );
    if (!plusAsSpace && query.includes("+"))
      warnings.push('"+" was kept as a plus sign. In form-encoded queries it means a space.');
    if (tracking.length) warnings.push(`Tracking parameters: ${[...new Set(tracking)].join(", ")}.`);

    const cleanUrl = stripTracking && tracking.length ? `${base}${kept.length ? `?${kept.join("&")}` : ""}${hash}` || null : null;
    return {
      summary: `${params.length} parameter${params.length === 1 ? "" : "s"}${tracking.length ? `, ${tracking.length} for tracking` : ""}`,
      mode: "parse" as const,
      result: JSON.stringify(root, null, 2),
      params,
      cleanUrl,
      warnings,
    };
  },
  examples: [
    {
      name: "Search URL with arrays and tracking",
      input: {
        text: "https://shop.example/search?q=running+shoes&size[]=9&size[]=10&filter[brand]=acme&utm_source=newsletter&utm_campaign=dec&page=2#results",
      },
      expect: {
        summary: "7 parameters, 2 for tracking",
        mode: "parse",
        result:
          '{\n  "q": "running shoes",\n  "size": [\n    "9",\n    "10"\n  ],\n  "filter": {\n    "brand": "acme"\n  },\n  "utm_source": "newsletter",\n  "utm_campaign": "dec",\n  "page": "2"\n}',
        params: [
          { key: "q", value: "running shoes" },
          { key: "size[]", value: "9" },
          { key: "size[]", value: "10" },
          { key: "filter[brand]", value: "acme" },
          { key: "utm_source", value: "newsletter" },
          { key: "utm_campaign", value: "dec" },
          { key: "page", value: "2" },
        ],
        cleanUrl: "https://shop.example/search?q=running+shoes&size[]=9&size[]=10&filter[brand]=acme&page=2#results",
        warnings: ["Tracking parameters: utm_source, utm_campaign."],
      },
    },
    {
      name: "Build from JSON",
      input: { text: '{"q":"café & bar","tags":["a","b"],"page":2,"sort":{"by":"price","dir":"asc"}}' },
      expect: {
        summary: "Built a query string with 6 parameters (brackets arrays)",
        mode: "build",
        result: "q=caf%C3%A9+%26+bar&tags[]=a&tags[]=b&page=2&sort[by]=price&sort[dir]=asc",
        params: [],
        cleanUrl: null,
        warnings: [],
      },
    },
  ],
  related: ["url-encoder", "http-status", "curl-converter", "json-formatter"],
  seo: {
    title: "Query String Parser - URL parameters to JSON and back",
    description:
      "Parse a URL or query string into a parameter table and nested JSON (a[b]=1, a[]=1), strip tracking parameters, or build a query string from a JSON object.",
    intro:
      "Paste a URL or query string to see every parameter decoded, as a table and as nested JSON. Paste a JSON object to build a query string. Tracking parameters are flagged and removed in a clean URL.",
    body: `## What this tool does

It splits a query string into its parameters, percent-decodes keys and values, and shows them in order (repeats included) plus as a JSON object, the way qs-style parsers (Express with \`qs\`, Rails/Rack, PHP) read them:

- \`a=1&a=2\` and \`a[]=1&a[]=2\` → \`{"a": ["1", "2"]}\`
- \`filter[brand]=acme\` → \`{"filter": {"brand": "acme"}}\`
- \`items[0][id]=7\` → \`{"items": [{"id": "7"}]}\`

Paste a whole URL and the part after \`?\` is used, with the \`#fragment\` set aside. Paste a JSON object instead and the tool **builds** a query string from it, with nested objects in bracket notation and arrays written the way your backend expects.

## Array formats

There's no standard for arrays in query strings, so frameworks differ. When building, choose:

- **repeat**: \`tag=a&tag=b\`, used by Go's \`url.Values\`, Spring, and \`URLSearchParams\`
- **brackets**: \`tag[]=a&tag[]=b\`, used by PHP, Rails and \`qs\`
- **comma**: \`tag=a,b\`, used by many REST APIs and OpenAPI's \`style=form, explode=false\`
- **index**: \`tag[0]=a&tag[1]=b\`

When parsing with **comma**, comma-separated values are split into arrays too.

## Things it warns about

- **Repeated keys** without brackets: PHP keeps the last value, \`URLSearchParams.get()\` returns the first, and \`qs\` makes an array, so the same URL can mean different things to different servers.
- **\`+\` vs \`%20\`**: in form encoding \`+\` is a space; elsewhere it's a literal plus. Toggle how \`+\` is read.
- **Double encoding** (\`%2520\`) and invalid \`%\` escapes.
- **\`__proto__\` keys**, a prototype-pollution vector in qs-style parsers; they're ignored.

## Tracking parameters

\`utm_*\`, \`gclid\`, \`fbclid\`, \`msclkid\`, \`mc_eid\` and other click IDs are flagged, and you get a clean URL with them removed and everything else, including order and encoding, left exactly as it was.

## Privacy

URLs often carry session tokens, email addresses and signed parameters. Parsing happens entirely in your browser, and nothing you paste is sent anywhere.

## From the terminal

\`toolshed qs "https://x.dev/?a=1&b[]=2" --raw\` prints the JSON, and \`toolshed qs '{"page":2}' --raw\` prints a query string.`,
    faq: [
      {
        q: "How do I pass an array in a query string?",
        a: "There are several conventions: repeat the key (a=1&a=2), use brackets (a[]=1&a[]=2), or join with commas (a=1,2). Use whichever your server framework parses; this tool builds all of them.",
      },
      {
        q: "Should spaces be + or %20 in a query string?",
        a: "Both work in query strings with form-encoding parsers, which read + as a space. %20 is unambiguous everywhere, while + is a literal plus in paths. When in doubt, use %20.",
      },
      {
        q: "Is it safe to remove utm parameters from a link?",
        a: "Yes for the page itself: utm_* and click IDs like gclid and fbclid are only read by analytics. Removing them stops the link from attributing your visit to a campaign.",
      },
    ],
  },
  since: "2026-12-05",
});
