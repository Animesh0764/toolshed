import type { APIRoute } from "astro";
import { skillMarkdown } from "../lib/agent-discovery";

export const GET: APIRoute = ({ site }) =>
  new Response(skillMarkdown(site?.href.replace(/\/$/, "") ?? ""), {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
