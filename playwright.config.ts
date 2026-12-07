import { defineConfig, devices } from "@playwright/test";

// Not 4321: that is `pnpm dev`, which would be silently reused and has no _headers.
const PORT = Number(process.env.E2E_PORT ?? 4329);

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Serves the built site WITH its _headers (CSP), unlike `astro preview`.
  webServer: {
    command: `PORT=${PORT} tsx scripts/serve-dist.ts`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
  },
});
