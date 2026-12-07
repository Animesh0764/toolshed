import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// "toolshed.dev" is a placeholder until the final name/domain is chosen (PRD §13).
export default defineConfig({
  site: "https://toolshed.dev",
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
