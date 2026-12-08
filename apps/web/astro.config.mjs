import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// Production domain (Cloudflare Workers custom domain). Also in public/robots.txt and the cli/mcp package.json homepage.
export default defineConfig({
  site: "https://toolshed.co.in",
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
