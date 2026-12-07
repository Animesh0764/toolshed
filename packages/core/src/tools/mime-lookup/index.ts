import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

interface Entry {
  source?: "iana" | "apache" | "nginx";
  charset?: string;
  compressible?: boolean;
  extensions?: string[];
}
type Db = Record<string, Entry>;

const MEDIA = /^(video|audio|image|font)\//;
const SOURCE_RANK: Record<string, number> = { iana: 3, apache: 2, nginx: 1 };

/** Practical advice for types that are commonly served wrong. */
const ADVICE: Record<string, string> = {
  "text/javascript":
    "RFC 9239 made text/javascript the standard type for JavaScript (including .mjs modules); application/javascript is obsolete but still accepted by browsers.",
  "application/wasm":
    "Browsers only stream-compile WebAssembly (WebAssembly.instantiateStreaming) when it's served as application/wasm.",
  "image/svg+xml":
    "SVG is XML and can contain scripts: serve user-uploaded SVGs with Content-Disposition: attachment or a strict CSP.",
  "application/json":
    "JSON is always UTF-8 (RFC 8259) and the type has no charset parameter; ;charset=utf-8 is harmless but unnecessary.",
  "text/html":
    "Always send charset=utf-8 with HTML, and X-Content-Type-Options: nosniff so browsers don't guess other types as HTML.",
  "application/octet-stream": "The generic binary type: browsers download it instead of displaying it.",
  "text/csv":
    "Excel opens UTF-8 CSV correctly only with a byte-order mark; add Content-Disposition: attachment; filename=… for downloads.",
  "application/manifest+json": "The W3C type for web app manifests (.webmanifest).",
  "font/woff2": "Fonts are fetched in CORS mode: serving them from another origin needs Access-Control-Allow-Origin.",
  "video/mp2t":
    ".ts is registered for MPEG transport streams (HLS video segments), not TypeScript, so servers and CDNs serve TypeScript source as video. Browsers don't run .ts anyway: ship compiled .js.",
  "application/rls-services+xml":
    ".rs is registered for RLS services XML, not Rust source; serve source code as text/plain if you need to show it.",
  "application/pdf": "Browsers display PDFs inline; add Content-Disposition: attachment to force a download.",
};

function lookupExtension(db: Db, ext: string): string[] {
  return Object.entries(db)
    .filter(([, e]) => e.extensions?.includes(ext))
    .sort(
      ([ta, a], [tb, b]) =>
        (SOURCE_RANK[b.source ?? ""] ?? 0) - (SOURCE_RANK[a.source ?? ""] ?? 0) ||
        // Same source: a media type (video/mp4) beats application/* (application/mp4); text/* doesn't (application/xml stays). x- types come last.
        Number(!MEDIA.test(ta)) - Number(!MEDIA.test(tb)) ||
        Number(/\/x-/.test(ta)) - Number(/\/x-/.test(tb)) ||
        ta.localeCompare(tb),
    )
    .map(([t]) => t);
}

export default defineTool({
  id: "mime-lookup",
  name: "MIME Type Lookup",
  short: "Find the MIME type for a file extension, or the extensions for a type, with header advice.",
  category: "api",
  keywords: [
    "mime type lookup",
    "file extension to mime type",
    "content type for extension",
    "mime type of json",
    "what mime type is",
    "media type list",
    "content-type header",
  ],
  aliases: ["mime", "content-type"],
  runtime: "pure",
  input: z.object({
    query: z
      .string()
      .describe("File extension, file name or MIME type")
      .meta({ widget: "text", placeholder: ".webp · report.tar.gz · application/json" }),
  }),
  output: z.object({
    summary: z.string(),
    type: z.string().nullable(),
    extensions: z.array(z.string()),
    header: z.string().nullable().describe("Content-Type header to send"),
    compressible: z.boolean().nullable().describe("Worth gzip or brotli compression"),
    source: z.string().nullable().describe("Where the mapping comes from (iana, apache, nginx)"),
    alternatives: z.array(z.string()).describe("Other types that claim this extension"),
    advice: z.array(z.string()),
  }),
  primary: "query",
  async run({ query }) {
    const q = query.trim().toLowerCase();
    if (!q)
      throw new ToolError("empty_input", "Enter a file extension, file name or MIME type.", {
        hint: "For example: png, .webp, archive.tar.gz or application/json.",
      });
    const db = (await import("mime-db")).default as Db;
    const advice: string[] = [];
    let type: string | null = null;
    let alternatives: string[] = [];
    let ext: string | null = null;
    // A type looks like top-level/subtype (parameters allowed); anything else with slashes is a path.
    if (/^(application|audio|font|haptics|image|message|model|multipart|text|video|example)\/[^/\s;]+(\s*;.*)?$/.test(q)) {
      const t = q.split(";")[0]?.trim() as string;
      if (!db[t])
        throw new ToolError("unknown_type", `${t} isn't in the media type database.`, {
          hint: "Check the spelling, or look up by extension instead.",
        });
      type = t;
    } else {
      const name = q.replace(/^.*[\\/]/, "");
      const compound = /\.tar\.(gz|bz2|xz|zst)$/.exec(name);
      if (compound)
        advice.push(
          `.tar.${compound[1]} is a tar archive compressed with ${compound[1]}; servers send the type of the outer compression.`,
        );
      ext = name.includes(".") ? (name.split(".").pop() as string) : name;
      const types = lookupExtension(db, ext);
      if (!types.length) {
        return {
          summary: `No registered MIME type for .${ext}; servers fall back to application/octet-stream.`,
          type: null,
          extensions: [],
          header: "Content-Type: application/octet-stream",
          compressible: null,
          source: null,
          alternatives: [],
          advice: [...advice, "Unknown extensions are usually served as application/octet-stream, which browsers download."],
        };
      }
      type = types[0] as string;
      alternatives = types.slice(1);
    }
    const e = db[type] as Entry;
    const textual = /^text\/|\+(xml|json)$|^application\/(json|javascript|xml|ld\+json|manifest\+json)$|^image\/svg\+xml$/.test(
      type,
    );
    const header = `Content-Type: ${type}${textual && type !== "application/json" && !/\+json$/.test(type) ? "; charset=utf-8" : ""}`;
    if (ADVICE[type]) advice.push(ADVICE[type] as string);
    if (alternatives.length) advice.push(`Other software may also map .${ext} to ${alternatives.join(", ")}.`);
    if (e.compressible === true) advice.push("Compressible: enable gzip or brotli for it on your server or CDN.");
    else if (e.compressible === false) advice.push("Already compressed: don't gzip it again.");
    return {
      summary: ext
        ? `.${ext} → ${type}`
        : `${type} → ${(e.extensions ?? []).map((x) => `.${x}`).join(", ") || "no standard extension"}`,
      type,
      extensions: e.extensions ?? [],
      header,
      compressible: e.compressible ?? null,
      source: e.source ?? null,
      alternatives,
      advice,
    };
  },
  examples: [
    {
      name: "Extension",
      input: { query: ".webp" },
      expect: {
        summary: ".webp → image/webp",
        type: "image/webp",
        extensions: ["webp"],
        header: "Content-Type: image/webp",
        compressible: null,
        source: "iana",
        alternatives: [],
        advice: [],
      },
    },
    {
      name: "JavaScript module",
      input: { query: "app.mjs" },
      expect: (o: unknown) => (o as { type: string }).type === "text/javascript",
    },
    {
      name: "Type to extensions",
      input: { query: "application/json; charset=utf-8" },
      expect: (o: unknown) => (o as { extensions: string[] }).extensions.includes("json"),
    },
  ],
  related: ["http-headers-analyzer", "http-status", "cors-debugger", "base64"],
  references: [
    { label: "IANA media types registry", url: "https://www.iana.org/assignments/media-types/media-types.xhtml" },
    { label: "mime-db (the dataset used by Express and most Node servers)", url: "https://github.com/jshttp/mime-db" },
  ],
  seo: {
    title: "MIME Type Lookup — file extension to Content-Type",
    description:
      "Look up the MIME type for any file extension, or the extensions for a media type, with the Content-Type header to send, compressibility and common pitfalls.",
    intro:
      "Type an extension, a file name or a MIME type to get the Content-Type header to send, the other extensions for that type, and whether it's worth compressing.",
    body: `## What this tool does

Servers, CDNs and object stores pick the \`Content-Type\` of a file from its extension. Get it wrong and browsers download what they should display, refuse to run scripts (with \`X-Content-Type-Options: nosniff\`), or can't stream-compile WebAssembly. This tool looks the extension up in **mime-db**, the database behind Express, \`send\`, \`serve-static\` and most Node.js servers, which combines the IANA registry with the Apache and nginx mappings.

- **Extension or file name → type:** \`png\`, \`.webp\`, \`photo.HEIC\` or a full path. When several types claim an extension, the IANA-registered one wins, then Apache's, then nginx's; the others are listed.
- **Type → extensions:** \`application/json\` or a full header value with parameters.
- The exact **Content-Type header** to send, with \`charset=utf-8\` for text types (and without it for JSON, which is always UTF-8).
- **Compressible:** whether gzip or brotli helps (text, JSON, SVG) or wastes CPU (images, video, archives).
- **Advice** for types that are often served wrong: JavaScript, WebAssembly, SVG, fonts, CSV, PDF and HTML.

## Common questions it answers

The JavaScript type is \`text/javascript\` (RFC 9239); \`application/javascript\` is obsolete. WebAssembly must be \`application/wasm\`. Web app manifests are \`application/manifest+json\`. Unknown extensions should be served as \`application/octet-stream\`, which browsers download rather than guess.

## Where the data comes from

mime-db merges the official IANA registry with the mappings shipped by Apache httpd and nginx, so it also knows widely used unregistered types such as \`application/x-7z-compressed\`. The \`source\` field tells you which: \`iana\` means registered.

## Setting it in practice

In nginx the mapping lives in \`mime.types\` and \`default_type\`; in Express, \`res.type('webp')\` uses the same mime-db data; for S3 and most object stores you set \`Content-Type\` per object at upload time, which is why files uploaded without it are often served as \`binary/octet-stream\`. Check what your server actually sends with \`curl -I\` and the HTTP headers analyzer.`,
    faq: [
      {
        q: "What is the MIME type for JavaScript?",
        a: "text/javascript, standardized by RFC 9239 for both classic scripts and .mjs modules. application/javascript still works but is obsolete.",
      },
      {
        q: "What MIME type should unknown files use?",
        a: "application/octet-stream. Browsers download it instead of trying to display it, which is the safe default.",
      },
      {
        q: "Should I add charset=utf-8 to application/json?",
        a: "It isn't needed: JSON is always UTF-8 and the media type defines no charset parameter. It's harmless, but text types such as text/html should always have it.",
      },
    ],
  },
  since: "2026-12-05",
});
