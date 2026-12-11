import type { APIRoute } from "astro";
import { serverCard } from "../../../lib/agent-discovery";

export const GET: APIRoute = ({ site }) =>
  new Response(JSON.stringify(serverCard(site?.href.replace(/\/$/, "") ?? ""), null, 2), {
    headers: { "Content-Type": "application/json" },
  });
