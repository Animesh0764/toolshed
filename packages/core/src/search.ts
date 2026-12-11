import MiniSearch from "minisearch";
import type { CategoryId } from "./define";

export interface SearchDoc {
  id: string;
  name: string;
  short: string;
  keywords: string[];
  aliases: string[];
  category: CategoryId;
  /** Page to open; defaults to /tools/<id>/. Quick-converter pages live at the top level. */
  url?: string;
}

export interface SearchHit {
  id: string;
  name: string;
  short: string;
  category: CategoryId;
  url?: string;
  score: number;
}

export function createToolSearch(docs: SearchDoc[]) {
  const ms = new MiniSearch<SearchDoc>({
    fields: ["id", "name", "short", "keywords", "aliases", "category"],
    storeFields: ["id", "name", "short", "category", "url"],
    extractField: (doc, field) => {
      const v = (doc as unknown as Record<string, unknown>)[field];
      return Array.isArray(v) ? v.join(" ") : (v as string);
    },
    searchOptions: { fuzzy: 0.2, prefix: true, boost: { name: 3, aliases: 3, id: 2, keywords: 1.5 } },
  });
  ms.addAll(docs);
  const byId = new Map(docs.map((d) => [d.id, d]));
  return (query: string, opts: { category?: CategoryId; limit?: number } = {}): SearchHit[] => {
    const q = query.trim();
    const limit = opts.limit ?? 10;
    const lower = q.toLowerCase();
    // Exact id/alias first ("json" → JSON Formatter, "sql" → SQL Formatter), then name prefix, then fuzzy score.
    const tier = (id: string) => {
      const d = byId.get(id) as SearchDoc;
      if (d.id === lower || d.aliases.some((a) => a.toLowerCase() === lower)) return 0;
      if (d.name.toLowerCase().startsWith(lower)) return 1;
      return 2;
    };
    const pool = q
      ? ms
          .search(q)
          .map((r) => ({
            id: r.id,
            name: r.name,
            short: r.short,
            category: r.category,
            ...(r.url ? { url: r.url } : {}),
            score: r.score,
          }))
          .sort((a, b) => tier(a.id) - tier(b.id) || b.score - a.score)
      : docs.map((d) => ({ id: d.id, name: d.name, short: d.short, category: d.category, score: 0 }));
    return pool.filter((h) => !opts.category || h.category === opts.category).slice(0, limit) as SearchHit[];
  };
}
