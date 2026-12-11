import { CATEGORIES, type SearchDoc } from "@toolshed/core";
import type { createToolSearch } from "@toolshed/core/search";
import { useEffect, useMemo, useRef, useState } from "react";
import { storage } from "./lib/storage";
import { Kbd } from "./Primitives";

type Index = SearchDoc[];
type Search = ReturnType<typeof createToolSearch>;
let indexPromise: Promise<{ docs: Index; search: Search }> | undefined;
/** Index and MiniSearch load on first open, keeping them out of every page's initial JS. */
const loadIndex = () => {
  indexPromise ??= Promise.all([
    fetch("/search-index.json").then((r) => r.json() as Promise<Index>),
    import("@toolshed/core/search"),
  ]).then(([docs, m]) => ({ docs, search: m.createToolSearch(docs) }));
  return indexPromise;
};

const catName = (id: string) => CATEGORIES.find((c) => c.id === id)?.name ?? id;

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [docs, setDocs] = useState<Index>();
  const [search, setSearch] = useState<Search>();
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing =
        e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !typing)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = (e: Event) => {
      const q = (e as CustomEvent<{ q?: string }>).detail?.q;
      if (q) setQ(q);
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("toolshed:palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("toolshed:palette", onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      lastFocus.current = document.activeElement as HTMLElement;
      loadIndex()
        .then((r) => {
          setDocs(r.docs);
          setSearch(() => r.search);
        })
        .catch(() => setDocs([]));
      setTimeout(() => inputRef.current?.focus(), 0);
    } else {
      setQ("");
      setActive(0);
      lastFocus.current?.focus?.();
    }
  }, [open]);

  const results = useMemo(() => {
    if (!docs || !search) return [];
    if (q.trim()) return search(q, { limit: 12 });
    // Empty query: favorites, then recents, then everything.
    const favs = storage.get<string[]>("favorites", []);
    const recents = storage.get<string[]>("recents", []);
    const order = [...new Set([...favs, ...recents, ...docs.map((d) => d.id)])];
    return order
      .map((id) => docs.find((d) => d.id === id))
      .filter((d): d is SearchDoc => !!d)
      .slice(0, 12);
  }, [q, docs, search]);

  if (!open) return null;

  const go = (id: string, newTab: boolean) => {
    const url = docs?.find((d) => d.id === id)?.url ?? `/tools/${id}/`;
    if (newTab) window.open(url, "_blank", "noopener");
    else location.href = url;
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: backdrop click closes; Escape is handled on the dialog
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-[12vh]" onClick={() => setOpen(false)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search tools"
        className="w-full max-w-[560px] overflow-hidden rounded-lg border border-line-strong bg-elev shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          else if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, results.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && results[active]) {
            e.preventDefault();
            go(results[active].id, e.metaKey || e.ctrlKey);
          }
        }}
      >
        <input
          ref={inputRef}
          // Focused as it mounts, so keystrokes typed right after ⌘K aren't lost.
          // biome-ignore lint/a11y/noAutofocus: the palette is a modal search box; focus on open is expected
          autoFocus
          className="w-full border-b border-line bg-transparent px-4 py-3 text-[15px] outline-none placeholder:text-faint"
          placeholder="Search tools…"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-activedescendant={results[active] ? `pal-${results[active].id}` : undefined}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
        />
        {!docs && <p className="px-4 py-2 text-[13px] text-faint">Loading…</p>}
        {docs && results.length === 0 && <p className="px-4 py-2 text-[13px] text-faint">No tools match “{q}”.</p>}
        <div id="palette-results" role="listbox" aria-label="Tools" className="max-h-[50vh] overflow-y-auto p-1">
          {results.map((r, i) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard selection goes through the combobox input (aria-activedescendant)
            <div
              key={r.id}
              id={`pal-${r.id}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              className={`flex cursor-pointer items-baseline gap-3 rounded-md px-3 py-2 ${i === active ? "bg-hover" : ""}`}
              onMouseMove={() => setActive(i)}
              onClick={(e) => go(r.id, e.metaKey || e.ctrlKey)}
            >
              <span className="text-[13.5px] text-fg">{r.name}</span>
              <span className="truncate text-[12.5px] text-dim">{r.short}</span>
              <span className="ml-auto shrink-0 text-[11px] text-faint">{catName(r.category)}</span>
            </div>
          ))}
        </div>
        <div className="flex gap-4 border-t border-line px-3 py-1.5 text-[11.5px] text-faint">
          <span>
            <Kbd>↵</Kbd> open
          </span>
          <span>
            <Kbd>⌘↵</Kbd> new tab
          </span>
          <span>
            <Kbd>esc</Kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
