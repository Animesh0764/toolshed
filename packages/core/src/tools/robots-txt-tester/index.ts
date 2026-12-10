import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { decide, groupsFor, parseRobots } from "./robots";

export default defineTool({
  id: "robots-txt-tester",
  name: "robots.txt Tester",
  short: "Test which URLs a crawler may fetch under a robots.txt, using Google's matching rules.",
  category: "api",
  keywords: [
    "robots.txt tester",
    "robots txt checker",
    "disallow",
    "googlebot",
    "crawler rules",
    "rfc 9309",
    "gptbot block",
    "seo crawl",
  ],
  aliases: ["robots", "robots-txt"],
  runtime: "pure",
  input: z.object({
    robots: z
      .string()
      .describe("Contents of robots.txt")
      .meta({ widget: "code", lang: "text", placeholder: "User-agent: *\nDisallow: /admin/\nAllow: /admin/public/" }),
    urls: z
      .string()
      .describe("URLs or paths to test, one per line")
      .meta({ widget: "textarea", placeholder: "/admin/settings\n/admin/public/logo.png\n/blog/" }),
    userAgent: z.string().default("Googlebot").describe("Crawler user agent, such as Googlebot, Bingbot or GPTBot"),
  }),
  output: z.object({
    summary: z.string(),
    matchedGroup: z.string().describe("The user-agent group that applies"),
    results: z.array(z.object({ url: z.string(), allowed: z.boolean(), rule: z.string(), line: z.number().int() })),
    sitemaps: z.array(z.string()),
    issues: z.array(z.object({ line: z.number().int(), message: z.string() })),
  }),
  primary: "robots",
  run({ robots, urls, userAgent }) {
    if (!robots.trim())
      throw new ToolError("empty_input", "robots.txt is empty.", {
        hint: "Paste the file's contents, from https://yoursite/robots.txt.",
      });
    const list = urls
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!list.length) throw new ToolError("no_urls", "No URLs to test.", { hint: "Add paths or full URLs, one per line." });
    const parsed = parseRobots(robots);
    if (new TextEncoder().encode(robots).length > 500 * 1024)
      parsed.issues.unshift({ line: 0, message: "Over 500 KiB: Google ignores everything after the first 500 KiB." });
    const { groups, matchedAgent } = groupsFor(parsed, userAgent.trim() || "*");
    const results = list.map((u) => {
      let path = u;
      try {
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) {
          const url = new URL(u);
          path = url.pathname + url.search;
        }
      } catch {
        // keep as a path
      }
      if (!path.startsWith("/")) path = `/${path}`;
      const d = decide(groups, path);
      return {
        url: u,
        allowed: d.allowed,
        rule: d.rule ? `${d.rule.allow ? "Allow" : "Disallow"}: ${d.rule.path}` : "",
        line: d.rule?.line ?? 0,
      };
    });
    const blocked = results.filter((r) => !r.allowed).length;
    const agent = matchedAgent ? `User-agent: ${matchedAgent}` : "no group (everything allowed)";
    return {
      summary: `${userAgent || "*"} · ${results.length - blocked} allowed, ${blocked} blocked · using ${agent}`,
      matchedGroup: agent,
      results,
      sitemaps: parsed.sitemaps,
      issues: parsed.issues,
    };
  },
  examples: [
    {
      name: "Admin area with a public exception",
      input: {
        robots:
          "User-agent: *\nDisallow: /admin/\nAllow: /admin/public/\nDisallow: /*.pdf$\nDisallow: /search?\n\nUser-agent: GPTBot\nDisallow: /\n\nSitemap: https://example.com/sitemap.xml",
        urls: "/admin/settings\n/admin/public/logo.png\n/docs/guide.pdf\n/docs/guide.pdf?v=2\n/search?q=shoes\nhttps://example.com/blog/",
        userAgent: "Googlebot",
      },
      expect: (o: unknown) => {
        const r = (o as { results: { allowed: boolean }[] }).results.map((x) => x.allowed);
        return JSON.stringify(r) === JSON.stringify([false, true, false, true, false, true]);
      },
    },
    {
      name: "AI crawler blocked everywhere",
      input: {
        robots: "User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nUser-agent: CCBot\nDisallow: /",
        urls: "/\n/blog/post",
        userAgent: "GPTBot",
      },
      expect: (o: unknown) => (o as { results: { allowed: boolean }[] }).results.every((r) => !r.allowed),
    },
  ],
  related: ["url-parser", "http-headers-analyzer", "glob-tester", "user-agent-parser"],
  seo: {
    title: "robots.txt Tester - check Allow and Disallow rules",
    description:
      "Test URLs against a robots.txt for Googlebot, Bingbot, GPTBot or any crawler. Uses RFC 9309 rules: longest match wins, * and $ wildcards, and grouped agents.",
    intro:
      "Paste a robots.txt and some URLs to see whether a crawler may fetch each one and which rule decided it. Matching follows RFC 9309, the standard Google uses.",
    body: `## How crawlers read robots.txt

robots.txt is a list of groups. Each group starts with one or more \`User-agent\` lines followed by \`Allow\` and \`Disallow\` rules. A crawler:

1. **Picks its group.** It looks for a group naming its product token, such as \`Googlebot\`, case-insensitively. If several groups name it, their rules are merged. Only if none does, it uses the \`*\` group. A crawler with its own group ignores the \`*\` group entirely, which surprises many site owners: rules for \`*\` don't apply to \`Googlebot\` once there's a \`User-agent: Googlebot\` section.
2. **Finds every rule whose path matches** the URL's path and query string. Paths are prefix matches: \`Disallow: /admin\` blocks \`/admin\`, \`/admin/\` and \`/administrator\`.
3. **Applies the most specific rule**, meaning the longest pattern. If an Allow and a Disallow are equally long, Allow wins. Rule order in the file doesn't matter.

With no matching rule, the URL is allowed. \`Disallow:\` with nothing after it allows everything, and \`/robots.txt\` itself is always allowed.

## Wildcards

Two special characters are supported, as defined by RFC 9309 and Google: \`*\` matches any sequence of characters, and \`$\` at the end anchors the match to the end of the URL. So \`Disallow: /*.pdf$\` blocks \`/docs/guide.pdf\` but not \`/docs/guide.pdf?v=2\`. Everything else, including \`?\`, is literal.

## What robots.txt doesn't do

It's a request to well-behaved crawlers, not access control: anyone can still fetch a disallowed URL. A blocked page can also still appear in search results if other sites link to it, without a snippet; to keep a page out of Google, allow crawling and use a \`noindex\` meta tag or \`X-Robots-Tag\` header instead. \`Noindex\` and \`Crawl-delay\` lines in robots.txt are ignored by Google, and the tool flags them.

## AI crawlers

To opt out of AI training crawlers, add groups for their tokens, such as \`GPTBot\` (OpenAI), \`ClaudeBot\` (Anthropic), \`CCBot\` (Common Crawl) and \`Google-Extended\` (Gemini training), with \`Disallow: /\`. Test each token here to confirm the group applies.`,
    faq: [
      {
        q: "If Allow and Disallow both match, which wins?",
        a: "The rule with the longer path wins. If they're the same length, Allow wins. The order of the lines doesn't matter for Google and other RFC 9309 crawlers.",
      },
      {
        q: "Why does Googlebot ignore my User-agent: * rules?",
        a: "Because the file also has a User-agent: Googlebot group. A crawler uses only the most specific group that names it, and falls back to * only when there's none. Copy the shared rules into the Googlebot group.",
      },
      {
        q: "Does Disallow remove a page from Google?",
        a: "No. It stops crawling, but the URL can still be indexed from links, shown without a description. To remove a page, let Google crawl it and add a noindex meta tag or X-Robots-Tag header.",
      },
    ],
  },
  references: [{ label: "RFC 9309: Robots Exclusion Protocol", url: "https://www.rfc-editor.org/rfc/rfc9309" }],
  since: "2026-12-10",
});
