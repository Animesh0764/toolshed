import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

type Scope = "component" | "rfc3986" | "form" | "uri";

function encode(s: string, scope: Scope): string {
  switch (scope) {
    case "component":
      return encodeURIComponent(s);
    case "rfc3986":
      return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    case "form":
      return new URLSearchParams({ x: s }).toString().slice(2);
    case "uri":
      return encodeURI(s);
  }
}

function position(text: string, index: number) {
  const before = text.slice(0, index);
  return { line: before.split("\n").length, column: index - before.lastIndexOf("\n") };
}

function decode(s: string, scope: Scope): string {
  const bad = /%(?![0-9A-Fa-f]{2})/.exec(s);
  if (bad)
    throw new ToolError("invalid_escape", `"${s.slice(bad.index, bad.index + 3)}" isn't a valid percent-escape.`, {
      hint: "A % must be followed by two hex digits. A literal % is written %25.",
      ...position(s, bad.index),
    });
  const input = scope === "form" ? s.replace(/\+/g, " ") : s;
  try {
    return scope === "uri" ? decodeURI(input) : decodeURIComponent(input);
  } catch {
    // Find the first escape sequence that isn't valid UTF-8.
    const re = /(?:%[0-9A-Fa-f]{2})+/g;
    for (let m = re.exec(input); m; m = re.exec(input)) {
      try {
        decodeURIComponent(m[0]);
      } catch {
        throw new ToolError("invalid_utf8", `"${m[0]}" doesn't decode to valid UTF-8.`, {
          hint: "The text was probably encoded as Latin-1 / Windows-1252 (e.g. %E9 for é). UTF-8 encodes é as %C3%A9.",
          ...position(input, m.index),
        });
      }
    }
    throw new ToolError("invalid_escape", "The input couldn't be decoded.");
  }
}

export default defineTool({
  id: "url-encoder",
  name: "URL Encode & Decode",
  short: "Percent-encode or decode text for URLs, query strings and form bodies.",
  category: "encoding",
  keywords: [
    "url encode",
    "url decode",
    "percent encoding",
    "encodeURIComponent",
    "urlencode online",
    "decode url string",
    "x-www-form-urlencoded",
  ],
  aliases: ["url", "urlencode", "urldecode", "percent-encode"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("Text to encode, or percent-encoded text to decode")
      .meta({ widget: "textarea", placeholder: "café & crème/50%" }),
    mode: z.enum(["auto", "encode", "decode"]).default("auto").describe("Mode (auto decodes text that has %XX escapes)"),
    scope: z
      .enum(["component", "rfc3986", "form", "uri"])
      .default("component")
      .describe("Encoding rules: component (encodeURIComponent), rfc3986 (strict), form (+ for spaces), uri (whole URL)"),
  }),
  output: z.object({
    summary: z.string(),
    mode: z.enum(["encode", "decode"]),
    result: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, mode, scope }) {
    if (!text)
      throw new ToolError("empty_input", "Input is empty.", { hint: "Paste text to encode or a URL-encoded string to decode." });
    const warnings: string[] = [];
    const hasEscapes = /%[0-9A-Fa-f]{2}/.test(text) || (scope === "form" && /\+/.test(text) && !/\s/.test(text));
    const m = mode === "auto" ? (hasEscapes ? "decode" : "encode") : mode;

    if (m === "decode") {
      const result = decode(text, scope);
      if (/%[0-9A-Fa-f]{2}/.test(result) && /%25[0-9A-Fa-f]{2}/i.test(text))
        warnings.push("The result still contains %XX escapes: the input was encoded twice. Decode it again.");
      if (scope !== "form" && text.includes("+") && !text.includes(" "))
        warnings.push(
          '"+" was kept as a plus sign. In form bodies and many query strings "+" means a space; choose the form scope to decode it that way.',
        );
      const changed = text.length - result.length;
      return {
        summary: `Decoded ${text.length} → ${result.length} characters${changed ? "" : " (nothing to decode)"}`,
        mode: "decode" as const,
        result,
        warnings,
      };
    }
    const result = encode(text, scope);
    if (/%[0-9A-Fa-f]{2}/.test(text)) warnings.push("Input already contains %XX escapes; encoding it again would double-encode.");
    if (scope === "uri" && /[?&=#]/.test(text) && !/^[a-z][a-z0-9+.-]*:/i.test(text))
      warnings.push("The uri scope leaves ? & = # unescaped. To put this text inside a query value, use the component scope.");
    return {
      summary: `Encoded ${text.length} → ${result.length} characters (${scope})`,
      mode: "encode" as const,
      result,
      warnings,
    };
  },
  examples: [
    {
      name: "Decode a URL-encoded URL",
      input: { text: "https%3A%2F%2Fexample.com%2Fsearch%3Fq%3Dcaf%C3%A9%20%26%20cr%C3%A8me" },
      expect: {
        summary: "Decoded 69 → 41 characters",
        mode: "decode",
        result: "https://example.com/search?q=café & crème",
        warnings: [],
      },
    },
    {
      name: "Encode a query value",
      input: { text: "café & crème/50%" },
      expect: {
        summary: "Encoded 16 → 36 characters (component)",
        mode: "encode",
        result: "caf%C3%A9%20%26%20cr%C3%A8me%2F50%25",
        warnings: [],
      },
    },
    {
      name: "Form encoding (+ for spaces)",
      input: { text: "name=Asha Rao&note=a+b", mode: "encode", scope: "form" },
      expect: {
        summary: "Encoded 22 → 30 characters (form)",
        mode: "encode",
        result: "name%3DAsha+Rao%26note%3Da%2Bb",
        warnings: [],
      },
    },
    {
      name: "Double-encoded input",
      input: { text: "hello%2520world" },
      expect: {
        summary: "Decoded 15 → 13 characters",
        mode: "decode",
        result: "hello%20world",
        warnings: ["The result still contains %XX escapes: the input was encoded twice. Decode it again."],
      },
    },
  ],
  related: ["query-string-parser", "base64", "http-status", "curl-converter"],
  seo: {
    title: "URL Encode & Decode - percent-encoding with UTF-8",
    description:
      "URL-encode or decode text in your browser. Choose encodeURIComponent, strict RFC 3986, form (+ for spaces) or whole-URL rules, and catch double encoding.",
    intro:
      "Paste text to percent-encode it for a URL, or paste an encoded string to decode it. Pick the rules that match where the text goes, and nothing you paste leaves your browser.",
    body: `## What this tool does

URLs can only contain a limited set of ASCII characters, so everything else is **percent-encoded**: each byte of the character's UTF-8 encoding becomes \`%\` plus two hex digits. \`é\` is two bytes in UTF-8, so it becomes \`%C3%A9\`, and a space becomes \`%20\`. In **auto** mode the tool decodes input that contains \`%XX\` escapes and encodes anything else.

## Which encoding rules to use

The right rules depend on where the text goes, and using the wrong one is the usual cause of broken links and signature mismatches:

- **component** (default) matches JavaScript's \`encodeURIComponent\`. Use it for a single query value or path segment. It escapes \`/ ? & = # +\`, so the value can't break the URL's structure.
- **rfc3986** additionally escapes \`! ' ( ) *\`, which RFC 3986 reserves. OAuth 1.0 signatures and AWS SigV4 canonical requests need this strict form.
- **form** follows \`application/x-www-form-urlencoded\`, as used by HTML forms and \`URLSearchParams\`: spaces become \`+\`, and a literal \`+\` becomes \`%2B\`. When decoding, \`+\` becomes a space.
- **uri** matches \`encodeURI\`. It leaves URL syntax such as \`: / ? & = #\` alone, so it's only for a complete URL that has unsafe characters, such as spaces, in it.

## Problems it catches

- **Double encoding:** \`%2520\` is an encoded \`%20\`. When the decoded result still contains escapes, the tool tells you the input was encoded twice.
- **Plus signs:** in form data \`+\` means a space, but in a path it's a literal plus. The tool warns when a \`+\` might be meant either way.
- **Invalid escapes:** a \`%\` that isn't followed by two hex digits is reported with its line and column.
- **Latin-1 input:** \`%E9\` is \`é\` in Latin-1 but invalid in UTF-8. The tool explains this instead of failing with "URI malformed".

## From the terminal

\`toolshed url "café & crème"\` prints \`caf%C3%A9%20%26%20cr%C3%A8me\`. Add \`--scope form\` for form bodies and \`--raw\` to print only the result.`,
    faq: [
      {
        q: "What's the difference between encodeURI and encodeURIComponent?",
        a: "encodeURI is for a whole URL and leaves characters like / ? & = # unescaped. encodeURIComponent is for one piece, such as a query value, and escapes those characters so they can't change the URL's structure. For values, use encodeURIComponent.",
      },
      {
        q: "Should a space be %20 or +?",
        a: "Both are correct in different places. In paths and in encodeURIComponent output a space is %20. In application/x-www-form-urlencoded data (HTML forms, URLSearchParams) it's +. Pick the form scope for the latter.",
      },
      {
        q: 'Why do I get "URIError: URI malformed"?',
        a: "Either a % isn't followed by two hex digits, or the escapes aren't valid UTF-8, usually because the text was encoded as Latin-1 (%E9 instead of %C3%A9). This tool shows which escape is the problem.",
      },
    ],
  },
  since: "2026-12-05",
});
