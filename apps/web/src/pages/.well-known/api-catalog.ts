import type { APIRoute } from "astro";
import { apiCatalog } from "../../lib/agent-discovery";

export const GET: APIRoute = ({ site }) =>
  new Response(JSON.stringify(apiCatalog(site?.href.replace(/\/$/, "") ?? ""), null, 2), {
    headers: { "Content-Type": "application/linkset+json" },
  });
