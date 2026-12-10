import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { decide, groupsFor, parseRobots } from "./robots";
import { VECTORS } from "./vectors";

const allowed = (robots: string, path: string, ua = "Googlebot") => {
  const p = parseRobots(robots);
  return decide(groupsFor(p, ua).groups, path).allowed;
};

describe("robots-txt-tester", () => {
  it("rejects empty robots.txt or URL list with a hint", async () => {
    for (const input of [
      { robots: "", urls: "/" },
      { robots: "User-agent: *", urls: "" },
    ]) {
      const r = await runTool(tool, input, createFixedContext());
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  // Examples from RFC 9309 §2.2.2 and Google's robots.txt specification.
  it("longest match wins, Allow wins ties", () => {
    const r = "User-agent: *\nAllow: /p\nDisallow: /";
    expect(allowed(r, "/page")).toBe(true);
    expect(allowed(r, "/other")).toBe(false);
    expect(allowed("User-agent: *\nAllow: /folder\nDisallow: /folder", "/folder/page")).toBe(true);
    expect(allowed("User-agent: *\nAllow: /page\nDisallow: /*.htm", "/page.htm")).toBe(false);
    expect(allowed("User-agent: *\nAllow: /$\nDisallow: /", "/")).toBe(true);
    expect(allowed("User-agent: *\nAllow: /$\nDisallow: /", "/page.htm")).toBe(false);
  });

  it("matches * and $ like Google's examples", () => {
    expect(allowed("User-agent: *\nDisallow: /*.php$", "/filename.php")).toBe(false);
    expect(allowed("User-agent: *\nDisallow: /*.php$", "/filename.php?parameters")).toBe(true);
    expect(allowed("User-agent: *\nDisallow: /fish*.php", "/fishheads/catfish.php?p")).toBe(false);
    expect(allowed("User-agent: *\nDisallow: /fish*.php", "/Fish.PHP")).toBe(true);
  });

  it("uses only the most specific group and merges same-agent groups", () => {
    const r = "User-agent: *\nDisallow: /private\n\nUser-agent: googlebot\nDisallow: /a\n\nUser-agent: Googlebot\nDisallow: /b";
    expect(allowed(r, "/private", "Googlebot")).toBe(true);
    expect(allowed(r, "/a", "Googlebot/2.1")).toBe(false);
    expect(allowed(r, "/b", "Googlebot")).toBe(false);
    expect(allowed(r, "/private", "Bingbot")).toBe(false);
  });

  it("treats consecutive user-agent lines as one group", () => {
    const r = "User-agent: a\nUser-agent: b\nDisallow: /x";
    expect(allowed(r, "/x", "b")).toBe(false);
  });

  it("compares percent-encoding case-insensitively and encodes UTF-8", () => {
    expect(allowed("User-agent: *\nDisallow: /a%3cd", "/a%3Cd")).toBe(false);
    expect(allowed("User-agent: *\nDisallow: /foo/bar/%E3%83%84", "/foo/bar/ツ")).toBe(false);
  });

  it("always allows /robots.txt and treats empty Disallow as allow-all", () => {
    expect(allowed("User-agent: *\nDisallow: /", "/robots.txt")).toBe(true);
    expect(allowed("User-agent: *\nDisallow:", "/anything")).toBe(true);
  });

  it("flags unsupported and misspelled directives", () => {
    const p = parseRobots("User-agent: *\nNoindex: /x\nDissallow: /y\nCrawl-delay: 10\nSitemap: https://x.dev/s.xml");
    expect(p.issues.map((i) => i.line)).toEqual([2, 3, 4]);
    expect(p.sitemaps).toEqual(["https://x.dev/s.xml"]);
  });
});

describe("robots-txt-tester vectors", () => {
  for (const v of VECTORS) it(v.name, () => expect(allowed(v.robots, v.path)).toBe(v.allowed));
});
