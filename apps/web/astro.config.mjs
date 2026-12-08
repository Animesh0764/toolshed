import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// Cloudflare Workers URL; change here (and in public/robots.txt) if a custom domain is added.
export default defineConfig({
  site: "https://toolshed.pulseapi.workers.dev",
  output: "static",
  trailingSlash: "always",
  build: { format: "directory", inlineStylesheets: "never" },
  integrations: [react(), sitemap()],
  vite: {
    plugins: [tailwindcss()],
    // Never inline scripts: the CSP allows only 'self' (plus hashes of Astro's island runtime).
    build: { assetsInlineLimit: 0 },
  },
});
