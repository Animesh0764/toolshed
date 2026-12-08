import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const BOTS: [RegExp, string, string][] = [
  [/Googlebot(?:-[A-Za-z]+)?\/([\d.]+)/, "Googlebot", "search crawler"],
  [/bingbot\/([\d.]+)/i, "Bingbot", "search crawler"],
  [/DuckDuckBot\/([\d.]+)/, "DuckDuckBot", "search crawler"],
  [/YandexBot\/([\d.]+)/, "YandexBot", "search crawler"],
  [/Baiduspider\/?([\d.]*)/, "Baiduspider", "search crawler"],
  [/Applebot\/([\d.]+)/, "Applebot", "search crawler"],
  [/GPTBot\/([\d.]+)/, "GPTBot (OpenAI)", "AI crawler"],
  [/ClaudeBot\/([\d.]+)/, "ClaudeBot (Anthropic)", "AI crawler"],
  [/PerplexityBot\/([\d.]+)/, "PerplexityBot", "AI crawler"],
  [/CCBot\/([\d.]+)/, "CCBot (Common Crawl)", "AI crawler"],
  [/facebookexternalhit\/([\d.]+)/, "Facebook link preview", "link preview"],
  [/Twitterbot\/([\d.]+)/, "Twitterbot", "link preview"],
  [/Slackbot(?:-LinkExpanding)? ?([\d.]*)/, "Slackbot", "link preview"],
  [/WhatsApp\/([\d.]+)/, "WhatsApp", "link preview"],
  [/LinkedInBot\/([\d.]+)/, "LinkedInBot", "link preview"],
  [/Discordbot\/([\d.]+)/, "Discordbot", "link preview"],
  [/curl\/([\d.]+)/, "curl", "HTTP client"],
  [/Wget\/([\d.]+)/, "Wget", "HTTP client"],
  [/python-requests\/([\d.]+)/, "python-requests", "HTTP client"],
  [/python-httpx\/([\d.]+)/, "httpx", "HTTP client"],
  [/aiohttp\/([\d.]+)/, "aiohttp", "HTTP client"],
  [/axios\/([\d.]+)/, "axios", "HTTP client"],
  [/node-fetch\/?([\d.]*)/, "node-fetch", "HTTP client"],
  [/^node$|undici/, "Node.js fetch (undici)", "HTTP client"],
  [/Go-http-client\/([\d.]+)/, "Go net/http", "HTTP client"],
  [/okhttp\/([\d.]+)/, "OkHttp", "HTTP client"],
  [/PostmanRuntime\/([\d.]+)/, "Postman", "HTTP client"],
  [/insomnia\/([\d.]+)/, "Insomnia", "HTTP client"],
  [/HeadlessChrome\/([\d.]+)/, "Headless Chrome", "automation"],
  [/(?:bot|crawler|spider|scraper)\b/i, "Unknown bot", "bot"],
];

function browser(ua: string): { name: string; version: string; engine: string } {
  const v = (re: RegExp) => re.exec(ua)?.[1] ?? "";
  if (/Edg(?:e|A|iOS)?\/([\d.]+)/.test(ua))
    return { name: "Microsoft Edge", version: v(/Edg(?:e|A|iOS)?\/([\d.]+)/), engine: /EdgiOS/.test(ua) ? "WebKit" : "Blink" };
  if (/OPR\/([\d.]+)/.test(ua)) return { name: "Opera", version: v(/OPR\/([\d.]+)/), engine: "Blink" };
  if (/SamsungBrowser\/([\d.]+)/.test(ua))
    return { name: "Samsung Internet", version: v(/SamsungBrowser\/([\d.]+)/), engine: "Blink" };
  if (/UCBrowser\/([\d.]+)/.test(ua)) return { name: "UC Browser", version: v(/UCBrowser\/([\d.]+)/), engine: "Blink" };
  if (/YaBrowser\/([\d.]+)/.test(ua)) return { name: "Yandex Browser", version: v(/YaBrowser\/([\d.]+)/), engine: "Blink" };
  if (/Vivaldi\/([\d.]+)/.test(ua)) return { name: "Vivaldi", version: v(/Vivaldi\/([\d.]+)/), engine: "Blink" };
  if (/FxiOS\/([\d.]+)/.test(ua)) return { name: "Firefox (iOS)", version: v(/FxiOS\/([\d.]+)/), engine: "WebKit" };
  if (/CriOS\/([\d.]+)/.test(ua)) return { name: "Chrome (iOS)", version: v(/CriOS\/([\d.]+)/), engine: "WebKit" };
  if (/Firefox\/([\d.]+)/.test(ua)) return { name: "Firefox", version: v(/Firefox\/([\d.]+)/), engine: "Gecko" };
  if (/(?:Chrome|Chromium)\/([\d.]+)/.test(ua))
    return { name: /Chromium\//.test(ua) ? "Chromium" : "Chrome", version: v(/(?:Chrome|Chromium)\/([\d.]+)/), engine: "Blink" };
  if (/Version\/([\d.]+).*Safari\//.test(ua)) return { name: "Safari", version: v(/Version\/([\d.]+)/), engine: "WebKit" };
  if (/Trident\/.*rv:([\d.]+)/.test(ua)) return { name: "Internet Explorer", version: v(/rv:([\d.]+)/), engine: "Trident" };
  if (/MSIE ([\d.]+)/.test(ua)) return { name: "Internet Explorer", version: v(/MSIE ([\d.]+)/), engine: "Trident" };
  if (/AppleWebKit\//.test(ua)) return { name: "WebKit-based app (in-app browser or WebView)", version: "", engine: "WebKit" };
  return { name: "unknown", version: "", engine: "unknown" };
}

const WINDOWS: Record<string, string> = {
  "10.0": "Windows 10 or 11",
  "6.3": "Windows 8.1",
  "6.2": "Windows 8",
  "6.1": "Windows 7",
  "6.0": "Windows Vista",
  "5.1": "Windows XP",
};

function os(ua: string): { name: string; version: string } {
  const win = /Windows NT ([\d.]+)/.exec(ua)?.[1];
  if (win) return { name: WINDOWS[win] ?? "Windows", version: win };
  const ios = /(?:iPhone|iPad|iPod).*? OS ([\d_]+)/.exec(ua)?.[1];
  if (ios) return { name: /iPad/.test(ua) ? "iPadOS" : "iOS", version: ios.replace(/_/g, ".") };
  const android = /Android ([\d.]+)/.exec(ua)?.[1];
  if (android) return { name: "Android", version: android };
  if (/Android/.test(ua)) return { name: "Android", version: "" };
  const cros = /CrOS \S+ ([\d.]+)/.exec(ua)?.[1];
  if (cros) return { name: "ChromeOS", version: cros };
  const mac = /Mac OS X ([\d_.]+)/.exec(ua)?.[1];
  if (mac) return { name: "macOS", version: mac.replace(/_/g, ".") };
  if (/Linux/.test(ua)) return { name: "Linux", version: "" };
  return { name: "unknown", version: "" };
}

function device(ua: string, osName: string): string {
  if (/iPad|Tablet|SM-T\d|Nexus (7|9|10)|Kindle|Silk/.test(ua) || (osName === "Android" && !/Mobile/.test(ua))) return "tablet";
  if (/Mobile|iPhone|iPod|Android.*Mobile|Windows Phone/.test(ua)) return "mobile";
  if (/SmartTV|SMART-TV|AppleTV|Web0S|Tizen.*TV|BRAVIA|CrKey/.test(ua)) return "TV";
  return "desktop";
}

export default defineTool({
  id: "user-agent-parser",
  name: "User-Agent Parser",
  short: "Parse a User-Agent string: browser, engine, OS, device type, bots and HTTP clients.",
  category: "api",
  keywords: [
    "user agent parser",
    "parse user agent",
    "what browser is this user agent",
    "user agent string decoder",
    "detect bot user agent",
    "ua parser online",
    "user agent reduction",
  ],
  aliases: ["ua", "useragent"],
  runtime: "pure",
  input: z.object({
    ua: z.string().describe("User-Agent string").meta({
      widget: "textarea",
      placeholder:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    }),
  }),
  output: z.object({
    summary: z.string(),
    browser: z.string(),
    browserVersion: z.string(),
    engine: z.string(),
    os: z.string(),
    osVersion: z.string(),
    device: z.string(),
    bot: z.string().nullable().describe("Bot, crawler or HTTP client, if it's one"),
    warnings: z.array(z.string()),
  }),
  primary: "ua",
  async run({ ua: raw }) {
    const ua = raw.trim().replace(/^User-Agent:\s*/i, "");
    if (!ua)
      throw new ToolError("empty_input", "Paste a User-Agent string.", {
        hint: "In the browser console, run navigator.userAgent; in server logs, it's the quoted string near the end of each line.",
      });
    const warnings: string[] = [];
    const botHit = BOTS.find(([re]) => re.test(ua));
    const b = browser(ua);
    const o = os(ua);
    const dev = botHit ? "bot" : device(ua, o.name);
    if (b.engine === "Blink" && /Chrome\/\d+\.0\.0\.0/.test(ua))
      warnings.push(
        "This is a reduced User-Agent: Chrome freezes the minor version, the OS version and the device model. Use User-Agent Client Hints (Sec-CH-UA-*) for those details.",
      );
    if (o.name === "macOS" && o.version === "10.15.7")
      warnings.push("macOS 10.15.7 is frozen in Safari, Chrome and Firefox user agents; the real macOS version can be newer.");
    if (o.name === "Windows 10 or 11")
      warnings.push(
        "Windows 10 and 11 both report Windows NT 10.0; only the Sec-CH-UA-Platform-Version client hint tells them apart.",
      );
    if (botHit?.[2].includes("crawler") && /Googlebot|bingbot/i.test(ua))
      warnings.push(
        "Anyone can send this User-Agent. Verify real Googlebot/Bingbot traffic with a reverse DNS lookup of the client IP.",
      );
    if (b.name.startsWith("Chrome (iOS)") || b.name.startsWith("Firefox (iOS)"))
      warnings.push("On iOS every browser uses Apple's WebKit engine, so this is WebKit, not Blink or Gecko.");
    const bot = botHit ? `${botHit[1]}${botHit[0].exec(ua)?.[1] ? ` ${botHit[0].exec(ua)?.[1]}` : ""} (${botHit[2]})` : null;
    const label =
      bot ??
      `${b.name}${b.version ? ` ${b.version.split(".")[0]}` : ""} on ${o.name}${o.version && !o.name.startsWith("Windows") ? ` ${o.version}` : ""}`;
    return {
      summary: `${label} · ${dev}`,
      browser: b.name,
      browserVersion: b.version,
      engine: b.engine,
      os: o.name,
      osVersion: o.version,
      device: dev,
      bot,
      warnings,
    };
  },
  examples: [
    {
      name: "Chrome on Windows",
      input: {
        ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
      expect: (o: unknown) => {
        const out = o as { summary: string; engine: string; warnings: string[] };
        return out.summary === "Chrome 131 on Windows 10 or 11 · desktop" && out.engine === "Blink" && out.warnings.length === 2;
      },
    },
    {
      name: "Safari on iPhone",
      input: {
        ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      },
      expect: {
        summary: "Safari 18 on iOS 18.1 · mobile",
        browser: "Safari",
        browserVersion: "18.1",
        engine: "WebKit",
        os: "iOS",
        osVersion: "18.1",
        device: "mobile",
        bot: null,
        warnings: [],
      },
    },
    {
      name: "Googlebot",
      input: {
        ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/131.0.6778.69 Safari/537.36",
      },
      expect: (o: unknown) =>
        (o as { bot: string; device: string }).bot === "Googlebot 2.1 (search crawler)" &&
        (o as { device: string }).device === "bot",
    },
  ],
  related: ["http-headers-analyzer", "cors-debugger", "http-status", "curl-converter"],
  seo: {
    title: "User-Agent Parser - browser, OS, device and bots",
    description:
      "Parse a User-Agent string into browser, version, engine, OS, device type, and detect crawlers, AI bots and HTTP clients. Explains Chrome's reduced user agents.",
    intro:
      "Paste a User-Agent from a log or a request to see which browser, OS and device sent it, or which crawler, AI bot or HTTP client. Frozen and misleading fields are explained.",
    body: `## What this tool does

A User-Agent header is a semi-structured string every browser and HTTP client sends. This tool reads it and reports the **browser** and version, the **rendering engine** (Blink, WebKit, Gecko), the **operating system** and version, the **device type** (desktop, mobile, tablet, TV) and whether the request came from a **bot**: search crawlers (Googlebot, Bingbot), AI crawlers (GPTBot, ClaudeBot, PerplexityBot, CCBot), link-preview fetchers (Slack, WhatsApp, Facebook, LinkedIn) or HTTP clients (curl, python-requests, Go, axios, Postman).

## Why User-Agents lie

Almost every browser's User-Agent starts with \`Mozilla/5.0\` and mentions \`Safari\` and \`like Gecko\` for historical compatibility, so naive matching gets things wrong; Chrome, Edge and Opera all contain "Chrome", and Edge must be checked first. Beyond that, browsers now deliberately hide details:

- **User-Agent reduction**: Chrome reports minor versions as \`.0.0.0\`, Android as \`K\` with no model, and freezes the OS version.
- **Frozen platforms**: macOS appears as 10.15.7 and Windows 11 as Windows NT 10.0 in every major browser.
- **iOS browsers** all use WebKit; "CriOS" is Chrome's UI on Apple's engine.
- **Bots can lie**: any script can send a Googlebot User-Agent. Verify real crawlers by reverse DNS on the client IP.

The tool flags each of these so you don't draw the wrong conclusion. For exact OS versions or device models, request User-Agent Client Hints (\`Sec-CH-UA-Platform-Version\`, \`Sec-CH-UA-Model\`) with an \`Accept-CH\` response header.

## Order of checks

Detection runs from most to least specific: known bots and HTTP clients first, then browsers that build on Chromium (Edge, Opera, Samsung Internet, Vivaldi, Yandex) before Chrome itself, then Firefox, then Safari, whose User-Agent is a subset of the others. That ordering is the whole trick of User-Agent parsing, and getting it wrong is why so many hand-written regexes report every browser as Safari.

## Use cases

Reading access logs and support tickets, checking which bots hit an endpoint, writing \`robots.txt\` rules for AI crawlers, and debugging "works in Chrome, not Safari" reports.

## Privacy

User-Agents are low-entropy on their own, but combined with other data they help fingerprinting. Parsing happens entirely in your browser.`,
    faq: [
      {
        q: "How do I find my browser's User-Agent?",
        a: "Open the developer console and run navigator.userAgent, or look at the User-Agent request header in the Network tab.",
      },
      {
        q: "Why does my Windows 11 PC show Windows 10?",
        a: "All major browsers send Windows NT 10.0 for both Windows 10 and 11. Only the Sec-CH-UA-Platform-Version client hint distinguishes them (13 or higher means Windows 11).",
      },
      {
        q: "How do I identify AI crawlers?",
        a: "They announce themselves as GPTBot, ClaudeBot, PerplexityBot, CCBot and similar. You can allow or block them per bot name in robots.txt.",
      },
    ],
  },
  since: "2026-12-05",
});
