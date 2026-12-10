import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** RFC 3492 punycode decoding of one label (without the xn-- prefix). */
export function punycodeDecode(input: string): string {
  const base = 36;
  const tMin = 1;
  const tMax = 26;
  let n = 128;
  let bias = 72;
  let i = 0;
  const out: number[] = [];
  const delim = input.lastIndexOf("-");
  if (delim > 0) for (const ch of input.slice(0, delim)) out.push(ch.charCodeAt(0));
  const digit = (c: number) => (c - 48 < 10 ? c - 22 : c - 65 < 26 ? c - 65 : c - 97 < 26 ? c - 97 : base);
  const adapt = (delta: number, numPoints: number, first: boolean) => {
    let d = first ? Math.floor(delta / 700) : delta >> 1;
    d += Math.floor(d / numPoints);
    let k = 0;
    while (d > ((base - tMin) * tMax) >> 1) {
      d = Math.floor(d / (base - tMin));
      k += base;
    }
    return k + Math.floor(((base - tMin + 1) * d) / (d + 38));
  };
  for (let pos = delim > 0 ? delim + 1 : 0; pos < input.length; ) {
    const oldi = i;
    let w = 1;
    for (let k = base; ; k += base) {
      if (pos >= input.length) throw new Error("bad punycode");
      const d = digit(input.charCodeAt(pos++));
      if (d >= base) throw new Error("bad punycode");
      i += d * w;
      const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
      if (d < t) break;
      w *= base - t;
    }
    bias = adapt(i - oldi, out.length + 1, oldi === 0);
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

const toUnicodeHost = (host: string) =>
  host
    .split(".")
    .map((l) => {
      if (!l.toLowerCase().startsWith("xn--")) return l;
      try {
        return punycodeDecode(l.slice(4));
      } catch {
        return l;
      }
    })
    .join(".");

const DEFAULT_PORTS: Record<string, string> = { "http:": "80", "https:": "443", "ws:": "80", "wss:": "443", "ftp:": "21" };
const TRACKING =
  /^(utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|igshid|yclid|_hsenc|_hsmi|ref_src|si)$/i;

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

export default defineTool({
  id: "url-parser",
  name: "URL Parser",
  short: "Split a URL into scheme, host, port, path, query and fragment, with parameters decoded.",
  category: "api",
  keywords: [
    "url parser",
    "parse url",
    "url decoder",
    "query string",
    "url components",
    "punycode",
    "remove utm parameters",
    "url breakdown",
  ],
  aliases: ["urlparse", "parse-url"],
  runtime: "pure",
  input: z.object({
    url: z.string().describe("URL to parse").meta({ placeholder: "https://user@example.com:8443/a/b?x=1&utm_source=x#top" }),
  }),
  output: z.object({
    summary: z.string(),
    href: z.string().describe("Normalised URL, as browsers serialise it"),
    protocol: z.string(),
    origin: z.string(),
    username: z.string(),
    password: z.string().describe("Masked"),
    hostname: z.string(),
    hostnameUnicode: z.string().describe("Internationalised domain name decoded from punycode"),
    port: z.string().describe("Explicit port, or the scheme's default in brackets"),
    pathname: z.string(),
    pathSegments: z.array(z.string()).describe("Decoded path segments"),
    search: z.string(),
    params: z.array(z.object({ key: z.string(), value: z.string(), raw: z.string() })),
    hash: z.string(),
    withoutTracking: z.string().describe("The URL with utm_*, fbclid, gclid and similar parameters removed"),
    warnings: z.array(z.string()),
  }),
  primary: "url",
  run({ url }) {
    const raw = url.trim();
    if (!raw)
      throw new ToolError("empty_input", "Input is empty.", { hint: "Paste a URL such as https://example.com/path?x=1." });
    const warnings: string[] = [];
    let u: URL;
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
    try {
      u = new URL(hasScheme ? raw : `https://${raw.replace(/^\/\//, "")}`);
    } catch {
      throw new ToolError("bad_url", `"${raw}" isn't a valid URL.`, {
        hint: "Check for spaces or stray characters; include the scheme, such as https://.",
      });
    }
    if (!hasScheme) warnings.push("No scheme given; parsed as https://.");
    if (/\s/.test(raw))
      warnings.push("The URL contains whitespace, which browsers percent-encode or strip. Encode spaces as %20.");
    if (u.username || u.password)
      warnings.push(
        "The URL contains credentials. Browsers hide or block them, and they end up in logs and history; send them in an Authorization header instead.",
      );
    if (/%25[0-9a-f]{2}/i.test(raw))
      warnings.push("Looks double-encoded: %25 followed by hex digits is an encoded percent sign.");
    const special = u.protocol in DEFAULT_PORTS;
    const port = u.port || (DEFAULT_PORTS[u.protocol] ? `(${DEFAULT_PORTS[u.protocol]})` : "");
    if (raw.includes(`:${DEFAULT_PORTS[u.protocol]}`) && !u.port)
      warnings.push(
        `Port ${DEFAULT_PORTS[u.protocol]} is the default for ${u.protocol.slice(0, -1)}, so it's dropped from the normalised URL.`,
      );
    const hostnameUnicode = toUnicodeHost(u.hostname);
    if (hostnameUnicode !== u.hostname)
      warnings.push(`Internationalised domain: shown to users as ${hostnameUnicode}. Check it isn't imitating another domain.`);
    const params = u.search
      ? u.search
          .slice(1)
          .split("&")
          .filter(Boolean)
          .map((pair) => {
            const eq = pair.indexOf("=");
            const k = eq === -1 ? pair : pair.slice(0, eq);
            const v = eq === -1 ? "" : pair.slice(eq + 1);
            return { key: safeDecode(k), value: safeDecode(v), raw: pair };
          })
      : [];
    const dupes = [...new Set(params.map((p) => p.key).filter((k, i, a) => a.indexOf(k) !== i))];
    if (dupes.length)
      warnings.push(
        `Repeated parameter${dupes.length > 1 ? "s" : ""}: ${dupes.join(", ")}. Frameworks differ on whether they keep the first, the last or all values.`,
      );
    const clean = new URL(u.href);
    const tracking = params.filter((p) => TRACKING.test(p.key));
    if (tracking.length) {
      const kept = params.filter((p) => !TRACKING.test(p.key)).map((p) => p.raw);
      clean.search = kept.length ? `?${kept.join("&")}` : "";
    }
    const pathSegments =
      special || u.pathname.startsWith("/") ? u.pathname.split("/").filter(Boolean).map(safeDecode) : [safeDecode(u.pathname)];
    const masked = u.password ? "•".repeat(Math.min(8, u.password.length)) : "";
    return {
      summary: `${u.protocol.slice(0, -1)} · ${hostnameUnicode || "(no host)"}${u.port ? `:${u.port}` : ""} · ${pathSegments.length} path segment${pathSegments.length === 1 ? "" : "s"} · ${params.length} param${params.length === 1 ? "" : "s"}${tracking.length ? ` (${tracking.length} tracking)` : ""}`,
      href: u.password ? u.href.replace(`:${u.password}@`, `:${masked}@`) : u.href,
      protocol: u.protocol,
      origin: u.origin,
      username: safeDecode(u.username),
      password: masked,
      hostname: u.hostname,
      hostnameUnicode,
      port,
      pathname: u.pathname,
      pathSegments,
      search: u.search,
      params,
      hash: u.hash ? safeDecode(u.hash) : "",
      withoutTracking: u.password ? clean.href.replace(`:${u.password}@`, `:${masked}@`) : clean.href,
      warnings,
    };
  },
  examples: [
    {
      name: "Campaign link with tracking parameters",
      input: {
        url: "https://shop.example.com:443/products/red%20shoes?size=9&color=red&utm_source=newsletter&utm_medium=email&fbclid=IwAR0x#reviews",
      },
      expect: (o: unknown) => {
        const out = o as { withoutTracking: string; params: unknown[]; pathSegments: string[]; port: string };
        return (
          out.withoutTracking === "https://shop.example.com/products/red%20shoes?size=9&color=red#reviews" &&
          out.params.length === 5 &&
          out.pathSegments[1] === "red shoes" &&
          out.port === "(443)"
        );
      },
    },
    {
      name: "Internationalised domain",
      input: { url: "https://xn--mnchen-3ya.de/stra%C3%9Fe?q=caf%C3%A9+au+lait" },
      expect: (o: unknown) => {
        const out = o as { hostnameUnicode: string; params: { value: string }[] };
        return out.hostnameUnicode === "münchen.de" && out.params[0]?.value === "café au lait";
      },
    },
  ],
  related: ["query-string-parser", "url-encoder", "http-headers-analyzer", "s3-presigned-url-decoder"],
  seo: {
    title: "URL Parser - split and decode any URL",
    description:
      "Parse a URL into scheme, host, port, path, query parameters and fragment, all decoded. Shows punycode domains in Unicode and strips utm and fbclid tracking.",
    intro:
      "Paste a URL to see every part of it decoded: scheme, credentials, host, port, path segments, query parameters and fragment. Tracking parameters are listed and a clean URL without them is ready to copy.",
    body: `## The parts of a URL

\`https://user:pass@shop.example.com:8443/products/red%20shoes?size=9#reviews\` breaks down as:

| Part | Value |
| --- | --- |
| Scheme | \`https\` |
| Credentials | \`user\` and a password (shown masked) |
| Host | \`shop.example.com\` |
| Port | \`8443\` (443 if omitted, the https default) |
| Path | \`/products/red%20shoes\`, segments \`products\` and \`red shoes\` |
| Query | \`?size=9\`, one parameter |
| Fragment | \`#reviews\`, which is never sent to the server |

The tool parses with the browser's own \`URL\` implementation, which follows the WHATWG URL Standard, so it splits URLs exactly the way browsers, Node.js and Deno do. The normalised \`href\` is what they'd send: lowercase host, default port removed, and characters that need it percent-encoded.

## Query parameters

Each parameter is shown with its key and value decoded (\`%20\` and \`+\` become spaces) next to the raw text. Repeated keys such as \`?tag=a&tag=b\` are all listed, with a warning, because frameworks disagree: PHP and Express keep different values, and some keep only the last one. For editing parameters or converting them to JSON, use the query string parser.

## Tracking parameters

\`utm_source\`, \`utm_medium\` and the other \`utm_*\` parameters, plus \`fbclid\`, \`gclid\`, \`msclkid\`, \`igshid\`, \`mc_cid\` and similar click IDs, exist only for analytics. The "without tracking" URL removes them and keeps everything else, so you can share a link without the campaign data.

## Internationalised domains

Domain names with non-ASCII letters are stored in DNS as punycode, such as \`xn--mnchen-3ya.de\` for \`münchen.de\`. The tool decodes punycode labels to Unicode. Look out for domains that use look-alike letters from other scripts to imitate a familiar site; the unicode inspector shows each character's script.

## Warnings

You're warned about credentials in the URL (they leak into logs and browser history), whitespace, double encoding (\`%2520\`), and a default port written out explicitly. Passwords in the URL are masked in every output field, so the result is safe to copy into a ticket or chat.`,
    faq: [
      {
        q: "Is the URL fragment sent to the server?",
        a: "No. The part after # stays in the browser; it's used for scrolling to an anchor and by single-page apps for routing. Servers never see it in the request.",
      },
      {
        q: "What's the difference between %20 and + in a URL?",
        a: "Both mean a space in the query string of an HTML form submission (application/x-www-form-urlencoded). In the path, only %20 is a space; a + there is a literal plus sign.",
      },
      {
        q: "What is punycode?",
        a: "An ASCII encoding for Unicode domain names, defined in RFC 3492. DNS only handles ASCII, so münchen.de is stored as xn--mnchen-3ya.de. Browsers show the Unicode form unless it looks like a spoofing attempt.",
      },
    ],
  },
  since: "2026-12-10",
});
