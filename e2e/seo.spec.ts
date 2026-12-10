import { expect, test } from "@playwright/test";
import { selected } from "./registry";

for (const tool of selected) {
  test(`${tool.id}: SEO essentials`, async ({ page }) => {
    const res = await page.goto(`/tools/${tool.id}/`);
    expect(res?.status()).toBe(200);
    const title = await page.title();
    expect(title.length, title).toBeLessThanOrEqual(60);
    const desc = await page.locator('meta[name="description"]').getAttribute("content");
    expect(desc?.length ?? 0).toBeGreaterThanOrEqual(120);
    expect(desc?.length ?? 0).toBeLessThanOrEqual(160);
    await expect(page.locator("h1")).toHaveCount(1);
    expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(new RegExp(`/tools/${tool.id}/$`));
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    const types = ld.map((s) => JSON.parse(s)["@type"]);
    expect(types).toEqual(expect.arrayContaining(["SoftwareApplication", "FAQPage", "BreadcrumbList"]));
    // Content is server-rendered: visible with JavaScript disabled too.
    // Text nodes joined with spaces: textContent glues adjacent elements ("</li><li>") into one word.
    const text = await page.locator("article").evaluate((el) => {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let out = "";
      while (w.nextNode()) out += ` ${w.currentNode.textContent}`;
      return out;
    });
    const words = text.split(/\s+/).filter(Boolean).length;
    expect(words).toBeGreaterThanOrEqual(300);
    // Open Graph image exists and is a PNG.
    const og = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(og).toMatch(new RegExp(`/og/${tool.id}\\.png$`));
    const img = await page.request.get(new URL(og ?? "", page.url()).pathname);
    expect(img.status()).toBe(200);
    expect((await img.body()).subarray(1, 4).toString()).toBe("PNG");
  });
}

test("no-JS: tool content and build-time output are in the HTML", async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  for (const tool of selected) {
    await page.goto(`/tools/${tool.id}/`);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(`[data-tool="${tool.id}"] [aria-live]`)).toBeVisible();
    await expect(page.locator("details").first()).toBeVisible();
  }
  await ctx.close();
});

test("site files: sitemap, robots, llms.txt", async ({ request }) => {
  for (const p of ["/sitemap-index.xml", "/robots.txt", "/llms.txt", "/llms-full.txt", "/search-index.json"]) {
    expect((await request.get(p)).status(), p).toBe(200);
  }
  const llms = await (await request.get("/llms.txt")).text();
  for (const t of selected) {
    expect(llms).toContain(`/tools/${t.id}.md)`);
    const md = await request.get(`/tools/${t.id}.md`);
    expect(md.status(), `/tools/${t.id}.md`).toBe(200);
    const text = await md.text();
    expect(text.startsWith(`# ${t.name}`)).toBe(true);
    expect(text).toContain("## Input");
    expect(text).toContain("## FAQ");
  }
});
