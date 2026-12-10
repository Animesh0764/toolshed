import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const ATTRS = new Set(["expires", "max-age", "domain", "path", "secure", "httponly", "samesite", "partitioned", "priority"]);
const SESSIONISH = /sess|sid|token|auth|jwt|login|remember/i;

function relative(ms: number): string {
  const s = Math.round(Math.abs(ms) / 1000);
  const units: [number, string][] = [
    [31536000, "year"],
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [n, u] of units)
    if (s >= n) {
      const v = Math.floor(s / n);
      return `${ms < 0 ? "" : "in "}${v} ${u}${v > 1 ? "s" : ""}${ms < 0 ? " ago" : ""}`;
    }
  return ms < 0 ? "just now" : `in ${s} seconds`;
}

const cookieSchema = z.object({
  name: z.string(),
  value: z.string(),
  attributes: z.array(z.object({ attribute: z.string(), value: z.string(), meaning: z.string() })),
  expires: z.string().describe("When the browser deletes it: a date, 'session' or 'deleted now'"),
  warnings: z.array(z.string()),
});

export default defineTool({
  id: "cookie-parser",
  name: "Cookie & Set-Cookie Parser",
  short: "Parse Set-Cookie and Cookie headers, with SameSite, Secure and HttpOnly explained.",
  category: "api",
  keywords: [
    "set-cookie parser",
    "cookie parser",
    "samesite",
    "httponly",
    "secure cookie",
    "cookie attributes",
    "__Host- prefix",
    "cookie debugger",
  ],
  aliases: ["cookie", "set-cookie"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    header: z
      .string()
      .describe("Set-Cookie headers (one per line) or a Cookie request header")
      .meta({ widget: "textarea", placeholder: "Set-Cookie: sid=abc123; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600" }),
  }),
  output: z.object({
    summary: z.string(),
    kind: z.enum(["set-cookie", "cookie"]),
    cookies: z.array(cookieSchema),
    totalBytes: z.number().int(),
    warnings: z.array(z.string()),
  }),
  primary: "header",
  run({ header }, ctx) {
    const text = header.trim();
    if (!text)
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste Set-Cookie response headers or a Cookie request header.",
      });
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const isCookieHeader =
      /^cookie\s*:/i.test(lines[0] as string) ||
      (lines.length === 1 &&
        !/^set-cookie\s*:/i.test(lines[0] as string) &&
        !(lines[0] as string)
          .split(";")
          .slice(1)
          .some((p) => ATTRS.has(p.split("=")[0]?.trim().toLowerCase() ?? "")));
    const now = ctx.now();
    const warnings: string[] = [];

    if (isCookieHeader) {
      const raw = lines.join("; ").replace(/^cookie\s*:\s*/i, "");
      const pairs = raw
        .split(";")
        .map((p) => p.trim())
        .filter(Boolean);
      const cookies = pairs.map((p) => {
        const eq = p.indexOf("=");
        return {
          name: eq === -1 ? "" : p.slice(0, eq).trim(),
          value: eq === -1 ? p : p.slice(eq + 1).trim(),
          attributes: [],
          expires: "",
          warnings: [] as string[],
        };
      });
      const names = cookies.map((c) => c.name);
      const dupes = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
      if (dupes.length)
        warnings.push(
          `Sent more than once: ${dupes.join(", ")}. This happens when cookies with the same name are set for different paths or domains; servers usually read the first, which is the most specific path.`,
        );
      const totalBytes = new TextEncoder().encode(raw).length;
      if (totalBytes > 8190)
        warnings.push(`The Cookie header is ${totalBytes} bytes; many servers reject request headers over 8 KB with 431 or 400.`);
      return {
        summary: `Cookie header · ${cookies.length} cookie${cookies.length === 1 ? "" : "s"} · ${totalBytes} bytes`,
        kind: "cookie" as const,
        cookies,
        totalBytes,
        warnings,
      };
    }

    const cookies = lines.map((line) => {
      const l = line.replace(/^set-cookie\s*:\s*/i, "");
      const [pair = "", ...rest] = l.split(";");
      const eq = pair.indexOf("=");
      const name = eq === -1 ? "" : pair.slice(0, eq).trim();
      const value = (eq === -1 ? pair : pair.slice(eq + 1)).trim().replace(/^"(.*)"$/, "$1");
      const w: string[] = [];
      const attrs = new Map<string, string>();
      const attributes: { attribute: string; value: string; meaning: string }[] = [];
      for (const part of rest) {
        const i = part.indexOf("=");
        const k = (i === -1 ? part : part.slice(0, i)).trim();
        const v = i === -1 ? "" : part.slice(i + 1).trim();
        if (!k) continue;
        const key = k.toLowerCase();
        attrs.set(key, v);
        let meaning: string;
        switch (key) {
          case "expires": {
            const d = new Date(v);
            meaning = Number.isNaN(d.getTime())
              ? "Unparseable date; the browser treats it as a session cookie"
              : `${d.toISOString()} (${relative(d.getTime() - now.getTime())})`;
            break;
          }
          case "max-age":
            meaning = /^-?\d+$/.test(v)
              ? Number(v) <= 0
                ? "Delete the cookie now"
                : `Expires after ${v} seconds (${relative(Number(v) * 1000)}); overrides Expires`
              : "Invalid: must be an integer; ignored";
            break;
          case "domain":
            meaning = `Sent to ${v.replace(/^\./, "")} and all its subdomains`;
            break;
          case "path":
            meaning = `Sent only for request paths under ${v || "/"}`;
            break;
          case "secure":
            meaning = "Sent only over HTTPS (and to localhost)";
            break;
          case "httponly":
            meaning = "Hidden from JavaScript (document.cookie), which limits theft through XSS";
            break;
          case "samesite":
            meaning =
              v.toLowerCase() === "strict"
                ? "Never sent on cross-site requests, even when following a link to the site"
                : v.toLowerCase() === "lax"
                  ? "Sent on top-level navigations from other sites, not on cross-site subrequests (images, fetch, iframes)"
                  : v.toLowerCase() === "none"
                    ? "Sent on all requests, including cross-site; requires Secure"
                    : "Unknown value; browsers treat it as Lax";
            break;
          case "partitioned":
            meaning = "CHIPS: stored per top-level site, so a third-party cookie can't track across sites; requires Secure";
            break;
          case "priority":
            meaning = "Chrome-only eviction priority (Low, Medium, High)";
            break;
          default:
            meaning = "Unknown attribute; browsers ignore it";
            w.push(`Unknown attribute "${k}" is ignored.`);
        }
        attributes.push({ attribute: k, value: v, meaning });
      }
      const secure = attrs.has("secure");
      const sameSite = attrs.get("samesite")?.toLowerCase();
      if (!name) w.push("No cookie name: a value without = is stored with an empty name, which servers rarely expect.");
      if (/[\s",;\\]/.test(value))
        w.push(
          "The value contains spaces, quotes, commas, semicolons or backslashes, which RFC 6265 doesn't allow unencoded. URL-encode it.",
        );
      if (sameSite === "none" && !secure) w.push("SameSite=None without Secure: browsers reject this cookie entirely.");
      if (!sameSite)
        w.push(
          "No SameSite: Chrome, Edge and Firefox treat it as Lax, so it isn't sent on cross-site requests. Set SameSite explicitly.",
        );
      if (!secure) w.push("Not Secure: the cookie is also sent over plain HTTP, where it can be read in transit.");
      if (!attrs.has("httponly") && SESSIONISH.test(name))
        w.push(`"${name}" looks like a session or auth cookie but isn't HttpOnly, so any script on the page can read it.`);
      if (name.startsWith("__Secure-") && !secure)
        w.push("__Secure- prefix requires the Secure attribute; browsers reject this cookie.");
      if (name.startsWith("__Host-") && (!secure || attrs.has("domain") || attrs.get("path") !== "/"))
        w.push("__Host- prefix requires Secure, Path=/ and no Domain; browsers reject this cookie.");
      if (attrs.has("partitioned") && !secure) w.push("Partitioned requires Secure.");
      if (attrs.get("domain")?.startsWith("."))
        w.push("The leading dot in Domain is ignored by modern browsers; subdomains are included whenever Domain is set.");
      const size = new TextEncoder().encode(name + value).length;
      if (size > 4096) w.push(`Name and value are ${size} bytes; browsers drop cookies over 4096 bytes.`);
      let expires = "session (deleted when the browser closes)";
      const maxAge = attrs.get("max-age");
      if (maxAge !== undefined && /^-?\d+$/.test(maxAge)) {
        const n = Number(maxAge);
        if (n <= 0) expires = "deleted now";
        else {
          const capped = Math.min(n, 400 * 86400);
          if (n > capped) w.push("Max-Age over 400 days: Chrome caps cookie lifetime at 400 days.");
          expires = new Date(now.getTime() + capped * 1000).toISOString();
        }
      } else if (attrs.has("expires")) {
        const d = new Date(attrs.get("expires") as string);
        if (!Number.isNaN(d.getTime())) {
          if (d.getTime() <= now.getTime()) expires = "deleted now (expiry is in the past)";
          else {
            const cap = now.getTime() + 400 * 86400 * 1000;
            if (d.getTime() > cap) w.push("Expires more than 400 days ahead: Chrome caps cookie lifetime at 400 days.");
            expires = new Date(Math.min(d.getTime(), cap)).toISOString();
          }
        }
      }
      return { name, value, attributes, expires, warnings: w };
    });
    const totalBytes = cookies.reduce((n, c) => n + new TextEncoder().encode(c.name + c.value).length, 0);
    const issues = cookies.reduce((n, c) => n + c.warnings.length, 0);
    return {
      summary: `${cookies.length} Set-Cookie header${cookies.length === 1 ? "" : "s"}${cookies.length === 1 ? ` · ${cookies[0]?.name}` : ""} · ${issues ? `${issues} warning${issues === 1 ? "" : "s"}` : "no warnings"}`,
      kind: "set-cookie" as const,
      cookies,
      totalBytes,
      warnings,
    };
  },
  examples: [
    {
      name: "A well-configured session cookie",
      input: { header: "Set-Cookie: __Host-sid=8f2a1c9e; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=86400" },
      expect: (o: unknown) => {
        const out = o as { cookies: { name: string; warnings: string[]; expires: string }[] };
        const c = out.cookies[0];
        return c?.name === "__Host-sid" && c.warnings.length === 0 && c.expires === "2026-12-11T00:00:00.000Z";
      },
    },
    {
      name: "Cross-site cookie missing Secure",
      input: { header: "Set-Cookie: session_token=abc; Domain=.example.com; SameSite=None" },
      expect: (o: unknown) => {
        const w = (o as { cookies: { warnings: string[] }[] }).cookies[0]?.warnings.join(" ") ?? "";
        return w.includes("browsers reject this cookie entirely") && w.includes("isn't HttpOnly");
      },
    },
    {
      name: "Cookie request header",
      input: { header: "Cookie: theme=dark; sid=abc123; sid=old456" },
      expect: (o: unknown) =>
        (o as { kind: string; cookies: unknown[] }).kind === "cookie" && (o as { cookies: unknown[] }).cookies.length === 3,
    },
  ],
  related: ["http-headers-analyzer", "cors-debugger", "jwt-decoder", "basic-auth-header"],
  seo: {
    title: "Set-Cookie Parser - SameSite, Secure, HttpOnly explained",
    description:
      "Paste Set-Cookie or Cookie headers to see every attribute explained: expiry, Domain, Path, SameSite, Secure, HttpOnly, Partitioned and __Host- prefix rules.",
    intro:
      "Paste Set-Cookie response headers or a Cookie request header. Each attribute is explained, the real expiry is worked out, and you're warned about anything browsers will reject or ignore.",
    body: `## Set-Cookie attributes

A \`Set-Cookie\` response header is \`name=value\` followed by attributes separated by semicolons (RFC 6265 and its successor draft, RFC 6265bis):

- **Expires** and **Max-Age** decide when the cookie is deleted. Max-Age (seconds) wins when both are set. With neither, it's a session cookie, deleted when the browser closes (though "continue where you left off" can restore it). Zero, a negative Max-Age or a past date deletes the cookie, which is how logout works. Chrome caps any lifetime at 400 days.
- **Domain** makes the cookie go to that domain and every subdomain. Without it, the cookie is host-only: sent only to the exact host that set it, which is safer.
- **Path** limits the cookie to URL paths under it. It's not a security boundary; scripts on other paths of the same origin can still read it.
- **Secure** sends the cookie only over HTTPS.
- **HttpOnly** hides it from \`document.cookie\`, so an XSS bug can't read it directly. Session and auth cookies should always have it.
- **SameSite** controls cross-site sending. \`Strict\` never sends it cross-site, \`Lax\` sends it on top-level link navigations only, and \`None\` always sends it but must be \`Secure\`. Without SameSite, modern browsers default to \`Lax\`.
- **Partitioned** (CHIPS) stores a third-party cookie separately for each top-level site, for embeds that need state without cross-site tracking.

## Cookie name prefixes

\`__Secure-\` cookies must be \`Secure\`. \`__Host-\` cookies must be \`Secure\`, have \`Path=/\` and no \`Domain\`, which locks them to one host so a subdomain can't overwrite them. Browsers reject cookies that break these rules, so the tool flags them.

## Cookie request headers

Paste a \`Cookie:\` header and the tool lists each name and value, the total size, and names sent more than once. Duplicates happen when the same name was set with different paths or domains; servers generally take the first, which is the one with the longest path.

## Privacy

Cookies often carry session tokens. This tool runs in your browser, sends nothing, and is marked sensitive: inputs aren't saved to history or share links.`,
    faq: [
      {
        q: "Why is my SameSite=None cookie not being set?",
        a: "Browsers reject SameSite=None cookies that aren't also Secure. Add Secure and serve the site over HTTPS; localhost counts as secure in Chrome and Firefox.",
      },
      {
        q: "What's the default SameSite value?",
        a: "Lax, in Chrome, Edge and Firefox when the attribute is missing. Safari's behaviour differs slightly, so set SameSite explicitly on every cookie.",
      },
      {
        q: "How do I delete a cookie?",
        a: "Send Set-Cookie with the same name, Path and Domain and Max-Age=0 (or an Expires date in the past). If Path or Domain differ, the browser treats it as a different cookie and the old one stays.",
      },
    ],
  },
  since: "2026-12-10",
});
