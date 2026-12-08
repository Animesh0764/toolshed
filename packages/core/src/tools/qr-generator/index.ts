import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** Escape a value inside a WIFI: payload (backslash, semicolon, comma, colon and double quote). */
const wifiEscape = (s: string) => s.replace(/([\\;,:"])/g, "\\$1");

const ECC_INFO: Record<string, string> = {
  L: "L recovers about 7% damage",
  M: "M recovers about 15% damage",
  Q: "Q recovers about 25% damage",
  H: "H recovers about 30% damage",
};

export default defineTool({
  id: "qr-generator",
  name: "QR Code Generator",
  short: "Make QR codes for text, links, Wi-Fi logins, email, phone and SMS, as SVG.",
  category: "generators",
  keywords: [
    "qr code generator",
    "wifi qr code",
    "svg qr code",
    "url to qr code",
    "qr code for link",
    "free qr code generator",
    "qr code without tracking",
    "terminal qr code",
  ],
  aliases: ["qr"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    type: z.enum(["text", "url", "wifi", "email", "phone", "sms"]).default("url").describe("What the QR code holds"),
    text: z
      .string()
      .describe("The link or text; for Wi-Fi the network name; for email the address; for phone and SMS the number")
      .meta({ widget: "textarea", placeholder: "https://toolshed.co.in" }),
    password: z
      .string()
      .default("")
      .describe("Wi-Fi password")
      .meta({ widget: "text", showWhen: { type: ["wifi"] } }),
    security: z
      .enum(["WPA", "WEP", "nopass"])
      .default("WPA")
      .describe("Wi-Fi security (WPA covers WPA2 and WPA3)")
      .meta({ showWhen: { type: ["wifi"] } }),
    hidden: z
      .boolean()
      .default(false)
      .describe("Hidden network")
      .meta({ showWhen: { type: ["wifi"] } }),
    subject: z
      .string()
      .default("")
      .describe("Email subject")
      .meta({ widget: "text", showWhen: { type: ["email"] } }),
    message: z
      .string()
      .default("")
      .describe("Message body")
      .meta({ widget: "textarea", showWhen: { type: ["email", "sms"] } }),
    ecc: z
      .enum(["L", "M", "Q", "H"])
      .default("M")
      .describe("Error correction (higher survives more damage but makes a denser code)"),
    margin: z
      .number()
      .int()
      .min(0)
      .max(10)
      .default(4)
      .describe("Quiet zone around the code, in modules (the standard asks for 4)"),
  }),
  output: z.object({
    summary: z.string(),
    qrSvg: z.string(),
    payload: z.string().describe("The exact text encoded in the QR code"),
    version: z.number(),
    modules: z.number().describe("Width and height in modules, without the margin"),
    terminal: z.string().describe("The code drawn with Unicode blocks, for a terminal"),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ type, text, password, security, hidden, subject, message, ecc, margin }) {
    const value = text.trim();
    if (!value)
      throw new ToolError("empty_input", type === "wifi" ? "Enter the Wi-Fi network name." : "Enter something to encode.", {
        hint: "For a link, paste the full URL including https://.",
      });
    const warnings: string[] = [];
    let payload: string;
    switch (type) {
      case "url": {
        payload = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
        if (payload !== value) warnings.push("Added https:// so phones open it as a link.");
        if (/^http:\/\//i.test(payload)) warnings.push("This is an http:// link; phones may warn that the site isn't secure.");
        break;
      }
      case "wifi": {
        if (security !== "nopass" && !password)
          throw new ToolError("missing_password", "Enter the Wi-Fi password, or choose no password.", {
            hint: "Choose security nopass for an open network.",
          });
        if (security === "WPA" && password.length > 0 && (password.length < 8 || password.length > 63))
          warnings.push("WPA passwords are 8 to 63 characters; check this one.");
        payload = `WIFI:T:${security};S:${wifiEscape(value)};${security === "nopass" ? "" : `P:${wifiEscape(password)};`}${hidden ? "H:true;" : ""};`;
        warnings.push("Anyone who scans or photographs this code gets the Wi-Fi password.");
        break;
      }
      case "email": {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) warnings.push("That doesn't look like an email address.");
        const q = new URLSearchParams();
        if (subject) q.set("subject", subject);
        if (message) q.set("body", message);
        const qs = q.toString().replace(/\+/g, "%20");
        payload = `mailto:${value}${qs ? `?${qs}` : ""}`;
        break;
      }
      case "phone":
      case "sms": {
        const num = value.replace(/[^\d+]/g, "");
        if (num.replace(/\D/g, "").length < 3)
          throw new ToolError("bad_number", "Enter a phone number.", {
            hint: "Include the country code, such as +91 98765 43210.",
          });
        if (!num.startsWith("+")) warnings.push("Add the country code (+91…) so the number works when scanned abroad.");
        payload = type === "phone" ? `tel:${num}` : `SMSTO:${num}:${message}`;
        break;
      }
      default:
        payload = text;
    }

    const { encode, renderSVG, renderUnicodeCompact } = await import("uqr");
    let qr: ReturnType<typeof encode>;
    try {
      qr = encode(payload, { ecc, border: margin });
    } catch {
      throw new ToolError("too_long", `That's too much data for a QR code at error correction ${ecc}.`, {
        hint: "A QR code holds up to about 2,900 bytes at level L and 1,270 at H. Shorten the text, use a lower level, or link to the content instead.",
      });
    }
    const qrSvg = renderSVG(payload, { ecc, border: margin, pixelSize: 8 });
    const terminal = renderUnicodeCompact(payload, { ecc, border: Math.min(margin, 2) });
    const modules = qr.size - 2 * margin;
    if (qr.version >= 15)
      warnings.push(
        `Version ${qr.version} (${modules}×${modules} modules) is dense; print it at least 4 cm wide, or shorten the content.`,
      );
    if (margin < 4) warnings.push("A quiet zone narrower than 4 modules can make the code harder to scan on busy backgrounds.");
    const kind = { text: "Text", url: "Link", wifi: "Wi-Fi login", email: "Email", phone: "Phone call", sms: "SMS" }[type];
    return {
      summary: `${kind} · version ${qr.version}, ${modules}×${modules} modules · ${ECC_INFO[ecc]}`,
      qrSvg,
      payload,
      version: qr.version,
      modules,
      terminal,
      warnings,
    };
  },
  examples: [
    {
      name: "Link",
      input: { type: "url", text: "https://toolshed.co.in", ecc: "M", margin: 4 },
      expect: (o: unknown) => {
        const out = o as { payload: string; version: number; modules: number; qrSvg: string };
        return (
          out.payload === "https://toolshed.co.in" && out.version === 2 && out.modules === 25 && out.qrSvg.startsWith("<svg")
        );
      },
    },
    {
      name: "Wi-Fi login",
      input: { type: "wifi", text: "Cafe;Guest", password: "chai:latte", security: "WPA" },
      expect: (o: unknown) => (o as { payload: string }).payload === "WIFI:T:WPA;S:Cafe\\;Guest;P:chai\\:latte;;",
    },
    {
      name: "Email with subject",
      input: { type: "email", text: "sponsor@toolshed.co.in", subject: "Sponsorship", message: "Hi there" },
      expect: (o: unknown) =>
        (o as { payload: string }).payload === "mailto:sponsor@toolshed.co.in?subject=Sponsorship&body=Hi%20there",
    },
  ],
  related: ["upi-link-generator", "url-encoder", "totp-generator", "uuid-generator"],
  seo: {
    title: "QR Code Generator - links, Wi-Fi and text, as SVG",
    description:
      "Create QR codes for links, Wi-Fi logins, email, phone numbers, SMS and plain text. Download a crisp SVG. No sign-up, no tracking redirect, made in your browser.",
    intro:
      "Choose what the QR code should hold, fill in the details, and download a sharp SVG you can print at any size. The code encodes your content directly, with no redirect service in between, and nothing leaves your browser.",
    body: `## No redirect, no expiry

Many free QR generators encode a short link to their own server, which then redirects to your URL. That lets them count scans, but the code stops working if the service shuts down or puts your link behind a paywall. This tool encodes your content itself: the QR code contains your URL, Wi-Fi details or text, and keeps working for as long as the content does.

## What you can encode

- **Link**: any URL. If you leave out the scheme, https:// is added so phones open it as a link.
- **Wi-Fi login**: the de facto \`WIFI:T:WPA;S:network;P:password;;\` format that iOS and Android cameras recognise and offer to join. Special characters in the network name or password (\`; , : \\ "\`) are escaped with a backslash, which many generators get wrong.
- **Email**: a \`mailto:\` link with optional subject and body.
- **Phone**: a \`tel:\` link that offers to call the number.
- **SMS**: the \`SMSTO:number:message\` format, which opens a text message with the body filled in.
- **Text**: anything else, encoded as UTF-8.

## Error correction and size

QR codes include redundancy so they still scan when partly damaged or covered: level L recovers about 7% damage, M 15%, Q 25% and H 30%. Higher levels make the code denser. M is a good default; use H if you'll put a logo over the middle or print on rough surfaces.

The tool shows the QR version (1 to 40) and the size in modules. Version 2, 25×25 modules, scans easily from a small printout; very long content produces dense codes that need a bigger print. The standard asks for a quiet zone of 4 modules of empty space around the code, which is the default margin.

## Formats

The SVG is vector, so it stays sharp at any print size; use it directly in web pages, documents and print layouts. The CLI and MCP server also return the code drawn with Unicode block characters, so \`toolshed qr https://example.com\` prints a scannable code right in your terminal.

## Privacy

Wi-Fi passwords and other content are encoded in your browser; nothing is sent anywhere, and share links are turned off for this tool.`,
    faq: [
      {
        q: "Do these QR codes expire?",
        a: "No. The code contains your content directly rather than a redirect link, so it works for as long as the link or details inside it are valid.",
      },
      {
        q: "How do I make a QR code for my Wi-Fi?",
        a: "Choose Wi-Fi login, enter the network name and password and pick the security type (WPA for WPA2 and WPA3 networks). Phones that scan it offer to join the network without typing the password.",
      },
      {
        q: "Which error correction level should I use?",
        a: "M (15%) suits most uses. Use H (30%) if a logo will cover part of the code or the print may get scratched, and L for the smallest code when the surface is clean.",
      },
    ],
  },
  since: "2026-12-08",
});
