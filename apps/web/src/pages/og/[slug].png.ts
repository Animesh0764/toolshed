import { categoryName } from "@toolshed/core";
import type { APIRoute, GetStaticPaths } from "astro";
import { meta } from "../../lib/data";
import { ogPng } from "../../lib/og";

export const getStaticPaths: GetStaticPaths = () => [
  ...meta.map((m) => ({
    params: { slug: m.id },
    props: { title: m.name, subtitle: m.short, label: categoryName(m.category), command: `toolshed ${m.aliases[0] ?? m.id}` },
  })),
  {
    params: { slug: "default" },
    props: {
      title: "Developer tools that respect your data",
      subtitle: "JSON, JWT, webhooks, cron, regex and more. In the browser, the terminal and your AI agent.",
      label: "Tools",
    },
  },
];

export const GET: APIRoute = async ({ props }) =>
  new Response(new Uint8Array(await ogPng(props as Parameters<typeof ogPng>[0])), { headers: { "Content-Type": "image/png" } });
