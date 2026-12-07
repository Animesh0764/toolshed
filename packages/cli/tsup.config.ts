import { defineConfig } from "tsup";

// Bundle everything (core, zod, jose, cron libs…) so `npx` installs a single package.
// Tool libraries stay lazy: dynamic imports inside run() become separate chunks.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node20",
  platform: "node",
  clean: true,
  splitting: true,
  noExternal: [/.*/],
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
});
