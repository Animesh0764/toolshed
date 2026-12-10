import type { APIRoute } from "astro";
import { SITE_NAME } from "../lib/data";

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify(
      {
        name: `${SITE_NAME}: developer tools`,
        short_name: SITE_NAME,
        description: "Developer tools that run in your browser, the terminal and your AI agent. Works offline.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#141519",
        theme_color: "#141519",
        icons: [
          { src: "/icons/192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      null,
      2,
    ),
    { headers: { "Content-Type": "application/manifest+json" } },
  );
