import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const cron = JSON.parse(readFileSync(new URL("../apps/web/src/content/cron.json", import.meta.url), "utf8")) as {
  slug: string;
  expression: string;
}[];
// A spread across families: first, middle, last, a macro and a 6-field one.
const sample = [
  cron[0],
  cron[Math.floor(cron.length / 2)],
  cron.at(-1),
  cron.find((c) => c.expression.startsWith("@")),
  cron.find((c) => c.expression.split(" ").length === 6),
].filter((c): c is { slug: string; expression: string } => !!c);

for (const c of sample) {
  test(`cron page ${c.slug}: prefilled, live, 0 requests, structured data`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    // A saved input from another visit must not replace the page's own expression.
    await page.addInitScript(() =>
      localStorage.setItem("ts:v1:input:cron-explainer", JSON.stringify({ expression: "1 2 3 4 5" })),
    );
    const requests: string[] = [];
    await page.goto(`/cron/${c.slug}/`);
    await expect(page.locator("h1")).toHaveCount(1);
    const input = page.locator('[data-tool="cron-explainer"] input').first();
    await expect(input).toHaveValue(c.expression);
    page.on(
      "request",
      (r) => ["fetch", "xhr"].includes(r.resourceType()) && !r.url().endsWith("/search-index.json") && requests.push(r.url()),
    );
    await input.fill("*/7 * * * *");
    await expect(page.locator('[data-tool="cron-explainer"] [aria-live]')).toContainText("7 minutes");
    expect(requests).toEqual([]);
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    const types = ld.flatMap((s) => [JSON.parse(s)].flat().map((x: { "@type": string }) => x["@type"]));
    expect(types).toEqual(expect.arrayContaining(["FAQPage", "BreadcrumbList"]));
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`/cron/${c.slug}/$`));
    expect(errors).toEqual([]);
  });
}

test("cron pages: no-JS content and index", async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto(`/cron/${cron[0]?.slug}/`);
  await expect(page.getByRole("heading", { name: "Field by field" })).toBeVisible();
  await expect(page.locator("details").first()).toBeVisible();
  await page.goto("/cron/");
  await expect(page.locator('main a[href^="/cron/"]')).toHaveCount(cron.length);
  await ctx.close();
});

test("cron pages are in the sitemap", async ({ request }) => {
  const index = await (await request.get("/sitemap-index.xml")).text();
  const first = /<loc>[^<]*\/(sitemap-\d+\.xml)<\/loc>/.exec(index)?.[1];
  const sm = await (await request.get(`/${first}`)).text();
  expect(sm).toContain(`/cron/${cron[0]?.slug}/`);
  expect(sm).toContain("/cron/</loc>");
});

for (const code of [200, 429, 520]) {
  test(`http-status page ${code}: prefilled, snippets, structured data`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.addInitScript(() => localStorage.setItem("ts:v1:input:http-status", JSON.stringify({ query: "418" })));
    await page.goto(`/http-status/${code}/`);
    await expect(page.locator("h1")).toContainText(`HTTP ${code}`);
    await expect(page.locator('[data-tool="http-status"] input').first()).toHaveValue(String(code));
    await expect(page.getByRole("heading", { name: `Returning ${code} in code` })).toBeVisible();
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(ld.flatMap((s) => [JSON.parse(s)].flat().map((x: { "@type": string }) => x["@type"]))).toEqual(
      expect.arrayContaining(["FAQPage", "BreadcrumbList"]),
    );
    expect(errors).toEqual([]);
  });
}

test("http-status index links every code", async ({ page }) => {
  await page.goto("/http-status/");
  expect(await page.locator('main a[href^="/http-status/"][href$="/"]').count()).toBeGreaterThan(60);
});

const regexes = JSON.parse(readFileSync(new URL("../apps/web/src/content/regex.json", import.meta.url), "utf8")) as {
  slug: string;
  pattern: string;
  valid: string[];
}[];
for (const r of [regexes[0], regexes.find((x) => x.slug === "letters-and-spaces"), regexes.at(-1)].filter(
  (x): x is (typeof regexes)[number] => !!x,
)) {
  test(`regex page ${r.slug}: prefilled, matches the valid examples, no ReDoS warning`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.addInitScript(() => localStorage.setItem("ts:v1:input:regex-tester", JSON.stringify({ pattern: "x" })));
    await page.goto(`/regex/${r.slug}/`);
    const ws = page.locator('[data-tool="regex-tester"]');
    await expect(ws.locator("input").first()).toHaveValue(r.pattern);
    await expect(ws.locator("[aria-live]")).toContainText(`${r.valid.length} match`);
    await expect(ws.getByText(/ReDoS|backtrack/)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Use it in code" })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

for (const mode of ["755", "600", "2775"]) {
  test(`chmod page ${mode}: prefilled, permissions table, structured data`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.addInitScript(() => localStorage.setItem("ts:v1:input:chmod-calculator", JSON.stringify({ mode: "777" })));
    await page.goto(`/chmod/${mode}/`);
    await expect(page.locator('[data-tool="chmod-calculator"] input').first()).toHaveValue(mode);
    await expect(page.getByRole("heading", { name: "Who can do what" })).toBeVisible();
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(ld.flatMap((s) => [JSON.parse(s)].flat().map((x: { "@type": string }) => x["@type"]))).toEqual(
      expect.arrayContaining(["FAQPage", "BreadcrumbList"]),
    );
    expect(errors).toEqual([]);
  });
}

for (const ext of ["json", "ts", "woff2"]) {
  test(`mime page .${ext}: prefilled, header, structured data`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto(`/mime/${ext}/`);
    await expect(page.locator('[data-tool="mime-lookup"] input').first()).toHaveValue(ext);
    await expect(page.getByRole("heading", { name: "Header to send" })).toBeVisible();
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(ld.flatMap((s) => [JSON.parse(s)].flat().map((x: { "@type": string }) => x["@type"]))).toEqual(
      expect.arrayContaining(["FAQPage", "BreadcrumbList"]),
    );
    expect(errors).toEqual([]);
  });
}

test("mime index links every extension", async ({ page }) => {
  const list = JSON.parse(readFileSync(new URL("../apps/web/src/content/mime.json", import.meta.url), "utf8")) as unknown[];
  await page.goto("/mime/");
  await expect(page.locator('main a[href^="/mime/"][href$="/"]')).toHaveCount(list.length);
});

// Intent pages: one from each group, prefilled with the page's preset, live, no data requests.
const intents = [
  ["sha256-generator", "hash-generator", "dffd6021bb2bd5b0af676290809ec3a53191dd81c7f70a4b28688a362182986f"],
  ["snake-case-converter", "case-converter", "user_account_id"],
  ["epoch-to-ist", "timestamp-converter", "2026-12-10"],
  ["mb-to-gb", "byte-size-converter", "1.5 GB"],
  ["px-to-rem", "css-unit-converter", "1.5rem"],
  ["hex-to-oklch", "color-converter", "oklch(50.19% 0.1954 268.09)"],
  ["binary-to-decimal", "number-base", "42"],
] as const;
for (const [slug, tool, expected] of intents) {
  test(`intent page /${slug}/: preset result, 0 requests, structured data`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    const requests: string[] = [];
    page.on(
      "request",
      (r) => ["fetch", "xhr"].includes(r.resourceType()) && !r.url().endsWith("/search-index.json") && requests.push(r.url()),
    );
    await page.goto(`/${slug}/`);
    await expect(page.locator("h1")).toHaveCount(1);
    await page.waitForLoadState("networkidle");
    await expect(page.locator(`[data-tool="${tool}"]`)).toContainText(expected);
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    const types = ld.flatMap((s) => [JSON.parse(s)].flat().map((x: { "@type": string }) => x["@type"]));
    expect(types).toEqual(expect.arrayContaining(["SoftwareApplication", "FAQPage", "BreadcrumbList"]));
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  });
}
