import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { base32Decode, base32Encode } from "../../lib/base32";
import { hmacBytes } from "../../lib/digest";

/** RFC 4226 HOTP with dynamic truncation; RFC 6238 TOTP uses counter = floor(time / period). */
export async function hotp(
  key: Uint8Array,
  counter: number,
  algo: "sha1" | "sha256" | "sha512",
  digits: number,
): Promise<string> {
  const msg = new Uint8Array(8);
  let c = BigInt(counter);
  for (let i = 7; i >= 0; i--) {
    msg[i] = Number(c & 0xffn);
    c >>= 8n;
  }
  const h = await hmacBytes(algo, key, msg);
  const o = (h[h.length - 1] as number) & 0x0f;
  const n = (((h[o] as number) & 0x7f) << 24) | ((h[o + 1] as number) << 16) | ((h[o + 2] as number) << 8) | (h[o + 3] as number);
  return String(n % 10 ** digits).padStart(digits, "0");
}

interface Params {
  key: Uint8Array;
  algo: "sha1" | "sha256" | "sha512";
  digits: number;
  period: number;
  issuer: string;
  account: string;
}

function fromUri(uri: string): Partial<Params> & { secretText: string } {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    throw new ToolError("invalid_uri", "That otpauth:// URI can't be parsed.");
  }
  if (u.protocol !== "otpauth:") throw new ToolError("invalid_uri", "Only otpauth:// URIs are supported.");
  if (u.host !== "totp")
    throw new ToolError("invalid_uri", `This is an ${u.host.toUpperCase()} URI; only TOTP is supported here.`, {
      hint: "HOTP (counter-based) codes need the current counter value.",
    });
  const secretText = u.searchParams.get("secret") ?? "";
  const label = decodeURIComponent(u.pathname.replace(/^\//, ""));
  const [labelIssuer, account] = label.includes(":") ? label.split(/:(.*)/s) : ["", label];
  const algo = (u.searchParams.get("algorithm") ?? "SHA1").toLowerCase();
  return {
    secretText,
    algo: (["sha1", "sha256", "sha512"].includes(algo) ? algo : "sha1") as Params["algo"],
    digits: Number(u.searchParams.get("digits") ?? 6),
    period: Number(u.searchParams.get("period") ?? 30),
    issuer: u.searchParams.get("issuer") ?? labelIssuer ?? "",
    account: account ?? "",
  };
}

export default defineTool({
  id: "totp-generator",
  name: "TOTP Code Generator (2FA)",
  short: "Generate and check TOTP 2FA codes from a base32 secret or otpauth:// URI, with setup QR.",
  category: "security",
  keywords: [
    "totp generator",
    "2fa code generator",
    "google authenticator code",
    "otpauth uri",
    "totp qr code",
    "one time password",
    "rfc 6238",
  ],
  aliases: ["totp", "2fa", "otp", "mfa"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    secret: z
      .string()
      .describe("Base32 secret or otpauth:// URI")
      .meta({ widget: "text", secret: true, placeholder: "JBSWY3DPEHPK3PXP" }),
    algorithm: z.enum(["sha1", "sha256", "sha512"]).default("sha1").describe("Hash (SHA-1 for most authenticator apps)"),
    digits: z.number().int().min(6).max(8).default(6).describe("Digits"),
    period: z.number().int().min(10).max(120).default(30).describe("Period (seconds)"),
    check: z.string().default("").describe("Code to check (optional)").meta({ widget: "text", placeholder: "123456" }),
    issuer: z.string().default("").describe("Issuer for the setup QR code").meta({ widget: "text", placeholder: "Acme" }),
    account: z
      .string()
      .default("")
      .describe("Account name for the setup QR code")
      .meta({ widget: "text", placeholder: "asha@acme.example" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().nullable().describe("Whether the checked code is valid now (±1 period); null if none given"),
    code: z.string(),
    secondsLeft: z.number(),
    previous: z.string(),
    next: z.string(),
    otpauthUri: z.string(),
    qrSvg: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "secret",
  async run(i, ctx) {
    if (!i.secret.trim())
      throw new ToolError("empty_input", "Enter the TOTP secret.", {
        hint: "It's the base32 text shown under the QR code when you set up 2FA, or the whole otpauth:// URI.",
      });
    const warnings: string[] = [];
    let p: Params;
    if (i.secret.trim().startsWith("otpauth://")) {
      const u = fromUri(i.secret.trim());
      p = {
        key: base32Decode(u.secretText, "secret", { secret: true }),
        algo: u.algo ?? "sha1",
        digits: u.digits ?? 6,
        period: u.period ?? 30,
        issuer: i.issuer || u.issuer || "",
        account: i.account || u.account || "",
      };
      if (u.algo !== "sha1" || u.digits !== 6 || u.period !== 30)
        warnings.push(
          "This URI uses non-default settings; Google Authenticator ignores algorithm, digits and period and may show wrong codes.",
        );
    } else
      p = {
        key: base32Decode(i.secret, "secret", { secret: true }),
        algo: i.algorithm,
        digits: i.digits,
        period: i.period,
        issuer: i.issuer,
        account: i.account,
      };
    if (!p.key.length) throw new ToolError("empty_input", "The secret is empty.");
    if (p.key.length < 16)
      warnings.push(`The secret is ${p.key.length * 8} bits. RFC 4226 requires at least 128 bits and recommends 160.`);

    const now = ctx.now().getTime() / 1000;
    const counter = Math.floor(now / p.period);
    const [code, previous, next] = await Promise.all([
      hotp(p.key, counter, p.algo, p.digits),
      hotp(p.key, counter - 1, p.algo, p.digits),
      hotp(p.key, counter + 1, p.algo, p.digits),
    ]);
    const secondsLeft = Math.ceil((counter + 1) * p.period - now);

    let valid: boolean | null = null;
    const check = i.check.replace(/\s+/g, "");
    if (check) {
      valid = check === code || check === previous || check === next;
      if (!valid) {
        for (let d = -10; d <= 10 && !valid; d++) {
          if (Math.abs(d) <= 1) continue;
          if ((await hotp(p.key, counter + d, p.algo, p.digits)) === check) {
            warnings.push(
              `That code was valid ${Math.abs(d) * p.period} s ${d < 0 ? "ago" : "from now"}: the clock on the device that made it is off by about that much.`,
            );
            break;
          }
        }
      }
    }
    const label = encodeURIComponent(p.issuer ? `${p.issuer}:${p.account}` : p.account || "account").replace(/%3A/g, ":");
    const qs = new URLSearchParams({
      secret: base32Encode(p.key, false),
      ...(p.issuer ? { issuer: p.issuer } : {}),
      algorithm: p.algo.toUpperCase(),
      digits: String(p.digits),
      period: String(p.period),
    });
    const otpauthUri = `otpauth://totp/${label}?${qs.toString()}`;
    const { renderSVG } = await import("uqr");
    return {
      summary:
        valid === null
          ? `${code} · ${secondsLeft} s left`
          : valid
            ? `${check} is valid`
            : `${check} isn't valid now (current code ${code})`,
      valid,
      code,
      secondsLeft,
      previous,
      next,
      otpauthUri,
      qrSvg: renderSVG(otpauthUri, { ecc: "M", border: 2, pixelSize: 6 }),
      warnings,
    };
  },
  examples: [
    {
      name: "Current code",
      input: { secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", issuer: "Acme", account: "asha@acme.example" },
      expect: (o: unknown) => {
        const out = o as { code: string; secondsLeft: number; otpauthUri: string };
        return (
          /^\d{6}$/.test(out.code) &&
          out.secondsLeft === 30 &&
          out.otpauthUri.startsWith("otpauth://totp/Acme:asha%40acme.example?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP")
        );
      },
    },
    {
      name: "From an otpauth:// URI",
      input: { secret: "otpauth://totp/GitHub:octocat?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=GitHub" },
      expect: (o: unknown) => /^\d{6}$/.test((o as { code: string }).code),
    },
  ],
  related: ["secret-generator", "hmac-generator", "base64", "jwt-decoder", "password-strength"],
  references: [
    { label: "RFC 6238: TOTP", url: "https://www.rfc-editor.org/rfc/rfc6238" },
    { label: "RFC 4226: HOTP", url: "https://www.rfc-editor.org/rfc/rfc4226" },
    { label: "Key Uri Format (otpauth://)", url: "https://github.com/google/google-authenticator/wiki/Key-Uri-Format" },
  ],
  seo: {
    title: "TOTP Generator — 2FA codes and otpauth QR codes",
    description:
      "Generate time-based 2FA codes from a base32 secret or otpauth:// URI, check a code against the clock, and create the setup QR code for authenticator apps.",
    intro:
      "Paste a TOTP secret to see the current 6-digit code, the previous and next ones, and how long it's valid. Check a code from a user, or build the QR code your authenticator app scans. Secrets stay in your browser.",
    body: `## What this tool does

Authenticator apps (Google Authenticator, Authy, 1Password, Microsoft Authenticator) generate time-based one-time passwords with RFC 6238: an HMAC of the current 30-second time step, keyed with a shared secret and truncated to 6 digits. This tool computes the same codes from the secret, so you can:

- **debug a 2FA integration**: see what code your server should accept right now, plus the previous and next ones
- **check a code** a user typed, with the usual ±1 period of tolerance, and find out if it was off because their device clock is wrong
- **create the setup QR code**: an \`otpauth://totp/Issuer:account?secret=…\` URI rendered as a QR that any authenticator app can scan
- **inspect an otpauth:// URI** from a QR code or an export

## Secrets and settings

Secrets are base32 (A–Z and 2–7), often shown in groups of four; spaces, hyphens, lowercase and missing padding are all accepted. The defaults are SHA-1, 6 digits and a 30-second period, which every app supports. SHA-256/512 and 8 digits are allowed by the standard, but Google Authenticator ignores those parameters and shows wrong codes, so the tool warns you. RFC 4226 requires a secret of at least 128 bits (160 recommended); shorter secrets are flagged.

## Clock skew

TOTP depends on both sides agreeing on the time. If a code doesn't match, the tool searches ten periods each way and tells you how far off the device's clock is, the most common cause of "my 2FA code doesn't work".

## Correctness

The implementation reproduces every RFC 6238 Appendix B test vector for SHA-1, SHA-256 and SHA-512 at 8 digits, and the tests cross-check it with an independent implementation on Node's \`crypto\`.

## Privacy

A TOTP secret lets anyone generate your codes. It stays in your browser: it isn't saved, sent or shareable by link. For real accounts, keep using your authenticator app; use this for development and debugging.`,
    faq: [
      {
        q: "Why doesn't my 2FA code match?",
        a: "Usually the clock: TOTP codes depend on the current time, so a device whose clock is off by more than about 30 seconds produces codes the server rejects. Enable automatic time on the device. The checker shows how far off a code is.",
      },
      {
        q: "What is an otpauth:// URI?",
        a: "The text inside a 2FA setup QR code: otpauth://totp/Issuer:account?secret=BASE32&issuer=Issuer. Authenticator apps read the secret and labels from it.",
      },
      {
        q: "Is it safe to paste a TOTP secret here?",
        a: "The secret is processed only in your browser and never stored or sent. Even so, treat it like a password and prefer test secrets.",
      },
    ],
  },
  since: "2026-12-05",
});
