import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const enc = (s: string) => {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
};

function dec(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Some old clients send ISO-8859-1; every byte maps to one character.
    return bin;
  }
}

const mask = (s: string) => (s ? `${s.slice(0, 1)}${"•".repeat(Math.max(3, Math.min(8, s.length - 1)))}` : "");

export default defineTool({
  id: "basic-auth-header",
  name: "Basic Auth Header Generator & Decoder",
  short: "Build an Authorization: Basic header from a username and password, or decode one.",
  category: "api",
  keywords: [
    "basic auth",
    "authorization header",
    "basic auth generator",
    "decode basic auth",
    "http basic authentication",
    "base64 username password",
    "curl -u",
  ],
  aliases: ["basic-auth", "basicauth"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    mode: z.enum(["build", "decode"]).default("build").describe("Build a header or decode one"),
    username: z
      .string()
      .default("")
      .describe("Username")
      .meta({ showWhen: { mode: ["build"] }, placeholder: "api" }),
    password: z
      .string()
      .default("")
      .describe("Password or API key")
      .meta({ showWhen: { mode: ["build"] }, secret: true }),
    header: z
      .string()
      .default("")
      .describe('Header to decode: "Authorization: Basic …", "Basic …" or the base64 part alone')
      .meta({ showWhen: { mode: ["decode"] }, secret: true, placeholder: "Basic YXBpOnNlY3JldA==" }),
  }),
  output: z.object({
    summary: z.string(),
    header: z.string().describe("Authorization header value"),
    token: z.string().describe("The base64 part"),
    username: z.string(),
    password: z.string().describe("Shown masked in the summary; the full value is here"),
    curl: z.string(),
    fetch: z.string(),
    warnings: z.array(z.string()),
  }),
  run({ mode, username, password, header }) {
    const warnings: string[] = [];
    let user = username;
    let pass = password;
    // A header with no username or password means decode, so `toolshed basic-auth --header "Basic …"` works without --mode.
    const decoding = mode === "decode" || (!!header.trim() && !username && !password);
    if (decoding) {
      const t = header
        .trim()
        .replace(/^authorization\s*:\s*/i, "")
        .replace(/^basic\s+/i, "")
        .trim();
      if (!t)
        throw new ToolError("empty_input", "Nothing to decode.", { hint: 'Paste a header such as "Basic YXBpOnNlY3JldA==".' });
      if (/^bearer\s/i.test(header.trim().replace(/^authorization\s*:\s*/i, "")))
        throw new ToolError("not_basic", "That's a Bearer token, not Basic auth.", {
          hint: "Use the JWT decoder for Bearer tokens.",
        });
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(t) || t.length % 4 === 1)
        throw new ToolError("bad_base64", "The credentials aren't valid base64.", {
          hint: "Basic auth credentials are base64 of username:password.",
        });
      const padded = t + "=".repeat((4 - (t.length % 4)) % 4);
      if (padded !== t) warnings.push("The base64 had no padding; servers following RFC 7617 may reject it.");
      const decoded = dec(padded);
      const colon = decoded.indexOf(":");
      if (colon === -1) {
        warnings.push("There's no colon, so this isn't username:password. Some APIs put a token here alone.");
        user = decoded;
        pass = "";
      } else {
        user = decoded.slice(0, colon);
        pass = decoded.slice(colon + 1);
      }
    } else {
      if (!username && !password)
        throw new ToolError("empty_input", "Enter a username and password.", {
          hint: "Many APIs use the API key as the username and leave the password empty.",
        });
      if (username.includes(":"))
        throw new ToolError("colon_in_username", "The username can't contain a colon.", {
          hint: "RFC 7617: the first colon separates username from password.",
        });
    }
    const token = enc(`${user}:${pass}`);
    if (/[^\x20-\x7e]/.test(user + pass))
      warnings.push('Non-ASCII characters are encoded as UTF-8 (RFC 7617 charset="UTF-8"). Old servers may expect ISO-8859-1.');
    warnings.push(
      "Base64 is an encoding, not encryption: anyone who sees this header has the password. Only send it over HTTPS.",
    );
    const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
    return {
      summary: `${decoding ? "Decoded" : "Built"} · user "${user}" · password ${pass ? mask(pass) : "(empty)"}`,
      header: `Basic ${token}`,
      token,
      username: user,
      password: pass,
      curl: `curl -u ${q(`${user}:${pass}`)} https://api.example.com/`,
      fetch: `fetch(url, { headers: { Authorization: "Basic ${token}" } })`,
      warnings,
    };
  },
  examples: [
    {
      name: "RFC 7617 example",
      input: { mode: "decode", header: "Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==" },
      expect: (o: unknown) => {
        const out = o as { username: string; password: string };
        return out.username === "Aladdin" && out.password === "open sesame";
      },
    },
    {
      name: "API key as username, empty password",
      input: { mode: "build", username: "demo_api_key_8f2a1c9e", password: "" },
      expect: (o: unknown) => (o as { header: string }).header === "Basic ZGVtb19hcGlfa2V5XzhmMmExYzllOg==",
    },
  ],
  related: ["base64", "jwt-decoder", "curl-converter", "http-headers-analyzer"],
  seo: {
    title: "Basic Auth Header Generator & Decoder",
    description:
      "Build an HTTP Authorization: Basic header from a username and password, or decode one. UTF-8 safe, with curl and fetch snippets. Nothing leaves your browser.",
    intro:
      "Enter a username and password to get the Authorization: Basic header, or paste a header to see the credentials inside it. It runs entirely in your browser and nothing is stored.",
    body: `## How HTTP Basic authentication works

Basic authentication, defined in RFC 7617, sends credentials in the \`Authorization\` request header:

1. Join the username and password with a colon: \`Aladdin:open sesame\`.
2. Encode the result as UTF-8 bytes and then base64: \`QWxhZGRpbjpvcGVuIHNlc2FtZQ==\`.
3. Send \`Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==\`.

A server that wants Basic auth answers an unauthenticated request with \`401 Unauthorized\` and \`WWW-Authenticate: Basic realm="…", charset="UTF-8"\`. The username can't contain a colon, because the first colon separates the two parts; the password can.

## Base64 is not encryption

Anyone who can see the header can decode it, as this tool does. Basic auth is only safe over HTTPS, and the credentials are sent with every request, so they appear wherever requests are logged without redaction. Prefer short-lived tokens where you can, and rotate any credential that has been pasted somewhere public.

## API keys as usernames

Many APIs use Basic auth to carry an API key: Stripe sends the secret key as the username with an empty password, so the encoded value ends with the encoded colon. Others, such as Razorpay, use the key ID as the username and the key secret as the password. Check the API's docs for which goes where.

## Decoding

Paste the whole header line, just the value after "Basic", or only the base64. The tool tells you when the base64 is missing its padding, when there's no colon, and when the value is a Bearer token rather than Basic credentials. Credentials are decoded as UTF-8, falling back to ISO-8859-1 for bytes that aren't valid UTF-8, which some older clients still send.

## Snippets

The output includes a curl command using \`-u\`, which builds the header for you, and a \`fetch\` call with the header set. The tool is marked sensitive: inputs aren't saved in your history or put in share links, and the CLI never prints them in errors.`,
    faq: [
      {
        q: "Is Basic auth secure?",
        a: "Only over HTTPS. The credentials are base64-encoded, not encrypted, so anyone who intercepts or logs the request can read them. Over TLS they're protected in transit like any other header.",
      },
      {
        q: "How do I send Basic auth with curl?",
        a: "Use curl -u username:password URL. curl builds the Authorization: Basic header itself. Leave the password empty (-u key:) when the API key is the username.",
      },
      {
        q: "Can the password contain a colon?",
        a: "Yes. Only the first colon separates username and password, so the username can't contain one but the password can.",
      },
    ],
  },
  references: [{ label: "RFC 7617: The 'Basic' HTTP Authentication Scheme", url: "https://www.rfc-editor.org/rfc/rfc7617" }],
  since: "2026-12-10",
});
