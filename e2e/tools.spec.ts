import { expect, type Page, test } from "@playwright/test";
import { selected } from "./registry";

/** Collect console errors, uncaught exceptions and CSP violations. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

for (const tool of selected) {
  test.describe(tool.id, () => {
    test("renders, runs its examples, no console errors, 0 requests after input", async ({ page }) => {
      const errors = watchErrors(page);
      const dataRequests: string[] = [];
      let armed = false;
      page.on("request", (r) => {
        if (!armed) return;
        if (
          ["fetch", "xhr", "eventsource", "websocket", "ping"].includes(r.resourceType()) &&
          !r.url().endsWith("/search-index.json")
        ) {
          dataRequests.push(`${r.method()} ${r.url()}`);
        }
      });

      // Network tools: never reach the internet from tests; they must degrade gracefully when a fetch fails.
      if (tool.runtime === "network") await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.abort());
      await page.goto(`/tools/${tool.id}/`);
      await expect(page.locator("h1")).toHaveCount(1);
      const ws = page.locator(`[data-tool="${tool.id}"]`);
      await expect(ws).toBeVisible();
      // Build-time output is in the HTML before hydration.
      await expect(ws.locator("[aria-live]")).toBeVisible();
      await page.waitForLoadState("networkidle");

      // User input starts here: walk through every example via the dropdown.
      armed = true;
      for (let i = 0; i < tool.examples.length; i++) {
        await ws.locator("#example-select").selectOption(String(i));
        const primary = tool.primary ? ws.locator(`[name="${tool.primary}"]`) : undefined;
        const exampleValue = ((tool.examples[i]?.input ?? {}) as Record<string, unknown>)[tool.primary as string];
        if (primary && (await primary.getAttribute("type")) === "file")
          // File inputs can't hold a value: the picked files are listed instead.
          await expect(ws.locator("[data-file-item]")).toHaveCount(Array.isArray(exampleValue) ? exampleValue.length : 1);
        else if (primary)
          await expect(primary).toHaveValue(
            String(((tool.examples[i]?.input ?? {}) as Record<string, unknown>)[tool.primary as string] ?? ""),
          );
        await expect(ws.locator('[aria-busy="false"]')).toBeVisible();
        await expect(ws.locator('[role="alert"]'), `example "${tool.examples[i]?.name}" errored`).toHaveCount(0);
        await expect(ws.locator("[aria-live]")).not.toBeEmpty();
      }

      // File tools: uploading a real file produces a downloadable result, read and built on the device.
      const fileInput = tool.primary ? ws.locator(`input[type="file"][name="${tool.primary}"]`) : undefined;
      if (fileInput && (await fileInput.count())) {
        await ws
          .getByRole("button", { name: /^Remove/ })
          .first()
          .waitFor();
        while (await ws.getByRole("button", { name: /^Remove/ }).count())
          await ws
            .getByRole("button", { name: /^Remove/ })
            .first()
            .click();
        const ex = (tool.examples[0]?.input ?? {}) as Record<string, unknown>;
        const raw = ex[tool.primary as string];
        const list = (Array.isArray(raw) ? raw : [raw]) as string[];
        const accept = (await fileInput.getAttribute("accept")) ?? "";
        await fileInput.setInputFiles(
          list.map((b64, k) => {
            const isPdf = Buffer.from(b64, "base64").subarray(0, 5).toString() === "%PDF-";
            const isPng = Buffer.from(b64, "base64")[0] === 0x89;
            const ext = isPdf ? "pdf" : isPng ? "png" : "jpg";
            return {
              name: `upload-${k + 1}.${ext}`,
              mimeType: isPdf ? "application/pdf" : isPng ? "image/png" : "image/jpeg",
              buffer: Buffer.from(b64, "base64"),
            };
          }),
        );
        expect(accept).not.toBe("");
        await expect(ws.locator("[data-file-item]").first()).toContainText("upload-1");
        await ws.getByRole("button", { name: /^Run/ }).first().click();
        await expect(ws.locator('[aria-busy="false"]')).toBeVisible();
        await expect(ws.locator('[role="alert"]')).toHaveCount(0);
        if (tool.examples.length && (await ws.locator("[data-download]").count())) {
          const dl = page.waitForEvent("download");
          await ws.locator("[data-download]").first().click();
          expect((await dl).suggestedFilename()).toMatch(/\.pdf$/);
        }
      }

      // Typing into the primary field re-runs live.
      if (tool.primary && !tool.heavy) {
        const primary = ws.locator(`[name="${tool.primary}"]`);
        await primary.fill("");
        await primary.pressSequentially("x");
        await expect(ws.locator('[role="alert"], [aria-live]').first()).toBeVisible();
      }

      if (tool.runtime !== "network") {
        expect(dataRequests, "data requests after user input").toEqual([]);
        await expect(ws.getByTestId("net-counter")).toContainText("0 requests");
      }
      expect(errors, "console errors / CSP violations").toEqual([]);
    });

    test("keyboard: palette finds it, ⌘↵ runs", async ({ page }) => {
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      await page.keyboard.press("ControlOrMeta+k");
      const dialog = page.getByRole("dialog", { name: "Search tools" });
      await expect(dialog).toBeVisible();
      await page.keyboard.type(tool.aliases[0] ?? tool.name);
      await expect(dialog.getByRole("option").first()).toContainText(tool.name);
      await page.keyboard.press("Enter");
      await page.waitForURL(`**/tools/${tool.id}/`);
      await page.waitForLoadState("networkidle");
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(page.locator(`[data-tool="${tool.id}"] [aria-busy="false"]`)).toBeVisible();
    });

    if (tool.sensitive) {
      test("sensitive: nothing persisted, share gated", async ({ page }) => {
        await page.goto(`/tools/${tool.id}/`);
        await page.waitForLoadState("networkidle");
        const ws = page.locator(`[data-tool="${tool.id}"]`);
        const primary = tool.primary ? ws.locator(`[name="${tool.primary}"]`) : undefined;
        if (primary && (await primary.getAttribute("type")) === "file")
          await primary.setInputFiles({
            name: "secret.pdf",
            mimeType: "application/pdf",
            buffer: Buffer.from("%PDF-1.7\nSECRET-SENTINEL"),
          });
        else if (primary) await primary.fill("SECRET-SENTINEL");
        await page.waitForTimeout(400);
        const stored = await page.evaluate(() => JSON.stringify(localStorage));
        expect(stored).not.toContain("SECRET-SENTINEL");
        expect(stored).not.toContain(Buffer.from("%PDF-1.7\nSECRET-SENTINEL").toString("base64"));
        expect(stored).not.toContain(`ts:v1:input:${tool.id}`);
        await ws.getByRole("button", { name: "Share" }).click();
        await expect(ws.getByRole("button", { name: /Share anyway/ })).toBeVisible();
        await expect(ws.getByText("Paste-safe")).toBeVisible();
      });
    }
  });
}
