import type { APIRoute } from "astro";
import { meta, metaById } from "../lib/data";
import { INTENT_PAGES } from "../lib/intent-pages";

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify([
      ...meta.map(({ id, name, short, keywords, aliases, category }) => ({ id, name, short, keywords, aliases, category })),
      // Quick converters: found by their exact search ("sha256", "hex to rgb"), opened at their own URL.
      ...INTENT_PAGES.map((p) => ({
        id: p.slug,
        name: p.h1.charAt(0).toUpperCase() + p.h1.slice(1),
        short: p.intro.split(". ")[0]?.replace(/\.$/, "") ?? p.name,
        keywords: [p.name, p.slug.replace(/-/g, " ")],
        aliases: [],
        category: metaById[p.tool]?.category,
        url: `/${p.slug}/`,
      })),
    ]),
    { headers: { "Content-Type": "application/json" } },
  );
