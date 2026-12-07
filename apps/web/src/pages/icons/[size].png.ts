import { readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import type { APIRoute, GetStaticPaths } from "astro";

/** PWA icons rendered from the favicon at build time. "maskable" adds the safe-zone padding Android expects. */
export const getStaticPaths: GetStaticPaths = () => [
  { params: { size: "192" } },
  { params: { size: "512" } },
  { params: { size: "maskable-512" } },
];

export const GET: APIRoute = ({ params }) => {
  const svg = readFileSync(new URL("../../../public/favicon.svg", import.meta.url), "utf8");
  const maskable = params.size?.startsWith("maskable");
  const size = Number(params.size?.replace("maskable-", ""));
  // Maskable: draw the glyph at 60% inside a full-bleed background.
  const src = maskable
    ? svg
        .replace(/<rect width="32" height="32" rx="7"/, '<rect width="32" height="32"')
        .replace(/<rect x="9" y="9" width="14" height="14" rx="3"/, '<rect x="11.2" y="11.2" width="9.6" height="9.6" rx="2"')
    : svg;
  const png = new Resvg(src, { fitTo: { mode: "width", value: size } }).render().asPng();
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } });
};
