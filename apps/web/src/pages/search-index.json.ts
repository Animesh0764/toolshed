import type { APIRoute } from "astro";
import { meta } from "../lib/data";

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify(
      meta.map(({ id, name, short, keywords, aliases, category }) => ({
        id,
        name,
        short,
        keywords,
        aliases,
        category,
      })),
    ),
    { headers: { "Content-Type": "application/json" } },
  );
