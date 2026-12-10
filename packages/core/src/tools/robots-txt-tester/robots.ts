/** robots.txt parsing and matching per RFC 9309 (the Robots Exclusion Protocol), which Google follows. */

export interface Rule {
  allow: boolean;
  path: string;
  line: number;
}
export interface Group {
  agents: string[];
  rules: Rule[];
  crawlDelay?: string;
  line: number;
}
export interface Parsed {
  groups: Group[];
  sitemaps: string[];
  issues: { line: number; message: string }[];
}

export function parseRobots(text: string): Parsed {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  const issues: { line: number; message: string }[] = [];
  let cur: Group | undefined;
  let lastWasAgent = false;
  text.split(/\r\n|\r|\n/).forEach((raw, i) => {
    const line = i + 1;
    const content = raw.replace(/#.*$/, "").trim();
    if (!content) return;
    const colon = content.indexOf(":");
    if (colon === -1) {
      issues.push({ line, message: `No colon: "${content}" isn't a directive and is ignored.` });
      return;
    }
    const key = content.slice(0, colon).trim().toLowerCase();
    const value = content.slice(colon + 1).trim();
    switch (key) {
      case "user-agent":
        if (!cur || !lastWasAgent) {
          cur = { agents: [], rules: [], line };
          groups.push(cur);
        }
        cur.agents.push(value.toLowerCase());
        lastWasAgent = true;
        return;
      case "allow":
      case "disallow":
        if (!cur) issues.push({ line, message: `${key} before any user-agent line is ignored.` });
        else if (value || key === "allow") cur.rules.push({ allow: key === "allow", path: value, line });
        // "Disallow:" with no path allows everything: no rule needed.
        if (value && !value.startsWith("/") && !value.startsWith("*"))
          issues.push({ line, message: `Path "${value}" should start with /.` });
        lastWasAgent = false;
        return;
      case "sitemap":
        sitemaps.push(value);
        return;
      case "crawl-delay":
        if (cur) cur.crawlDelay = value;
        issues.push({ line, message: "Crawl-delay isn't part of RFC 9309; Google ignores it (Bing and Yandex honour it)." });
        lastWasAgent = false;
        return;
      default:
        if (/^(useragent|user agent|dissallow|disalow|alow)$/.test(key))
          issues.push({ line, message: `Misspelled directive "${key}" is ignored.` });
        else if (key === "noindex")
          issues.push({
            line,
            message:
              "Noindex in robots.txt isn't supported (Google stopped in 2019). Use a meta robots tag or X-Robots-Tag header.",
          });
        else if (key !== "host" && key !== "clean-param")
          issues.push({ line, message: `Unknown directive "${key}" is ignored.` });
        lastWasAgent = false;
    }
  });
  return { groups, sitemaps, issues };
}

/** Normalise percent-encoding so /a%2fb and /a%2Fb compare equal, and encode raw non-ASCII. */
function norm(p: string): string {
  return p
    .replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase())
    .replace(/[^\x21-\x7e]/g, (c) =>
      [...new TextEncoder().encode(c)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`).join(""),
    );
}

/** Pattern → RegExp: `*` matches any sequence, a trailing `$` anchors the end; everything else is a prefix match. */
export function ruleRegex(pattern: string): RegExp {
  const anchored = pattern.endsWith("$");
  const body = norm(anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/** The groups that apply to a user agent: exact product-token match, else "*". Same-agent groups merge. */
export function groupsFor(p: Parsed, userAgent: string): { groups: Group[]; matchedAgent: string } {
  const token = userAgent.toLowerCase().split("/")[0]?.trim() ?? "";
  const exact = p.groups.filter((g) => g.agents.includes(token));
  if (exact.length) return { groups: exact, matchedAgent: token };
  const star = p.groups.filter((g) => g.agents.includes("*"));
  return { groups: star, matchedAgent: star.length ? "*" : "" };
}

export function decide(groups: Group[], path: string): { allowed: boolean; rule?: Rule } {
  const target = norm(path || "/");
  if (target === "/robots.txt") return { allowed: true };
  let best: Rule | undefined;
  for (const g of groups)
    for (const r of g.rules) {
      if (!r.path) continue;
      if (!ruleRegex(r.path).test(target)) continue;
      // Most specific (longest) pattern wins; on a tie, Allow wins (RFC 9309 §2.2.2).
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow && !best.allow)) best = r;
    }
  return best ? { allowed: best.allow, rule: best } : { allowed: true };
}
