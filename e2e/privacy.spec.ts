import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const DIST = new URL("../apps/web/dist/", import.meta.url).pathname;
const html = (d: string): string[] =>
  readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? html(join(d, f)) : f.endsWith(".html") ? [join(d, f)] : [],
  );

test("_headers ships a strict CSP", () => {
  const h = readFileSync(join(DIST, "_headers"), "utf8");
  expect(h).toMatch(/Content-Security-Policy: default-src 'self';/);
  expect(h).toMatch(/connect-src 'self'(;| https?:\/\/[^\s;]+;)/);
  expect(h).toMatch(/frame-ancestors 'none'/);
  expect(h).not.toMatch(/script-src[^;]*'unsafe-inline'/);
});

test("no external scripts in any built page", () => {
  for (const f of html(DIST)) {
    const s = readFileSync(f, "utf8");
    expect(s, f).not.toMatch(/<script[^>]+src=["']?(https?:)?\/\//i);
  }
});

test("pages are served with the CSP and it doesn't break hydration", async ({ page }) => {
  const res = await page.goto("/tools/json-formatter/");
  expect(res?.headers()["content-security-policy"]).toContain("default-src 'self'");
  const violations: string[] = [];
  page.on("console", (m) => /Content Security Policy/i.test(m.text()) && violations.push(m.text()));
  await page.waitForLoadState("networkidle");
  await page.locator('[name="text"]').fill('{"a":1}');
  await expect(page.locator('[data-output="formatted"]')).toHaveText('{\n  "a": 1\n}');
  expect(violations).toEqual([]);
});

test("PWA: manifest, icons and an active service worker", async ({ page }) => {
  const manifest = await (await page.request.get("/manifest.webmanifest")).json();
  expect(manifest.icons.map((i: { src: string }) => i.src)).toEqual([
    "/icons/192.png",
    "/icons/512.png",
    "/icons/maskable-512.png",
  ]);
  for (const i of manifest.icons) expect((await page.request.get(i.src)).status()).toBe(200);
  await page.goto("/");
  await page.evaluate(async () => navigator.serviceWorker.ready);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          navigator.serviceWorker.controller?.state ?? navigator.serviceWorker.getRegistration().then((r) => r?.active?.state),
      ),
    )
    .toBe("activated");
});

test("offline: a visited tool page still loads and runs", async ({ page, context }) => {
  await page.goto("/tools/json-formatter/");
  await page.evaluate(async () => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the service worker, which caches the page and its chunks
  await page.waitForSelector('[aria-busy="false"]');
  await context.setOffline(true);
  await page.reload();
  await page.locator('[name="text"]').fill('{"offline":true}');
  await expect(page.locator('[data-output="formatted"]')).toHaveText('{\n  "offline": true\n}');
});
