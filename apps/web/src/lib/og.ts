/**
 * Build-time Open Graph images (1200×630 PNG) rendered with satori + resvg.
 * Colors come from the dark theme in packages/ui/src/tokens.css, so the cards follow the design tokens.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";

const require = createRequire(import.meta.url);
const font = (pkg: string, file: string) => readFileSync(require.resolve(`${pkg}/files/${file}`));

const FONTS = [
  {
    name: "Geist",
    data: font("@fontsource/geist-sans", "geist-sans-latin-400-normal.woff"),
    weight: 400 as const,
    style: "normal" as const,
  },
  {
    name: "Geist",
    data: font("@fontsource/geist-sans", "geist-sans-latin-600-normal.woff"),
    weight: 600 as const,
    style: "normal" as const,
  },
  {
    name: "Geist Mono",
    data: font("@fontsource/geist-mono", "geist-mono-latin-400-normal.woff"),
    weight: 400 as const,
    style: "normal" as const,
  },
];

function tokens(): Record<string, string> {
  const css = readFileSync(require.resolve("@toolshed/ui/tokens.css"), "utf8");
  const root = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));
  return Object.fromEntries(
    [...root.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{3,8})/g)].map((m) => [m[1] as string, m[2] as string]),
  );
}
const T = tokens();

type El = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: (El | string)[]): El => ({
  type,
  props: { style, children },
});

export async function ogPng(o: { title: string; subtitle: string; label: string; command?: string }): Promise<Buffer> {
  // satori adds padding outside width/height, so the content box is sized explicitly inside a fixed canvas.
  const inner = h(
    "div",
    { width: 1056, height: 486, display: "flex", flexDirection: "column", justifyContent: "space-between" },
    h(
      "div",
      { display: "flex", alignItems: "center", gap: 14, fontSize: 28, color: T["text-dim"] },
      h("div", { width: 26, height: 26, border: `3px solid ${T.text}`, borderRadius: 6 }),
      h("div", { fontFamily: "Geist Mono", color: T.text }, "toolshed"),
      h("div", { color: T["text-faint"] }, "/"),
      h("div", {}, o.label),
    ),
    h(
      "div",
      { display: "flex", flexDirection: "column", gap: 24 },
      h("div", { fontSize: o.title.length > 36 ? 64 : 76, fontWeight: 600, letterSpacing: -1.5, lineHeight: 1.05 }, o.title),
      h("div", { fontSize: 32, color: T["text-dim"], lineHeight: 1.35, maxWidth: 1000 }, o.subtitle),
    ),
    h(
      "div",
      { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 24 },
      h(
        "div",
        {
          fontFamily: "Geist Mono",
          color: T.accent,
          padding: "10px 18px",
          border: `1px solid ${T.border}`,
          borderRadius: 8,
          background: T["bg-elev"],
        },
        o.command ?? "npx toolshed-cli",
      ),
      h("div", { color: T.ok }, "Runs in your browser · CLI · MCP"),
    ),
  );
  const tree = h(
    "div",
    { width: 1200, height: 630, display: "flex", padding: 72, background: T.bg, color: T.text, fontFamily: "Geist" },
    inner,
  );
  const svg = await satori(tree as never, { width: 1200, height: 630, fonts: FONTS });
  return new Resvg(svg, { fitTo: { mode: "width", value: 1200 } }).render().asPng();
}
