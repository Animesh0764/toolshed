/** Static, input-free files that the page may fetch; excluded from the counter and disclosed in its tooltip. */
export const EXCLUDED_PATHS = ["/search-index.json"];
const COUNTED = new Set(["fetch", "xmlhttprequest", "beacon", "other"]);

/**
 * Counts fetch/XHR/beacon requests that start after the user's first input.
 * Lazy-loaded code chunks (initiatorType "script"/"link") aren't data requests and aren't counted.
 */
export function startNetCounter(onChange: (count: number) => void): () => void {
  if (typeof PerformanceObserver === "undefined") return () => {};
  let armed = false;
  let count = 0;
  const arm = () => {
    armed = true;
  };
  const opts = { capture: true, once: true } as const;
  window.addEventListener("keydown", arm, opts);
  window.addEventListener("input", arm, opts);
  window.addEventListener("paste", arm, opts);
  window.addEventListener("pointerdown", arm, opts);
  const obs = new PerformanceObserver((list) => {
    if (!armed) return;
    for (const e of list.getEntries() as PerformanceResourceTiming[]) {
      if (!COUNTED.has(e.initiatorType)) continue;
      if (e.initiatorType === "other" && !/^https?:/.test(e.name)) continue;
      try {
        const u = new URL(e.name);
        if (u.origin === location.origin && EXCLUDED_PATHS.includes(u.pathname)) continue;
        // The site's own hashed code (e.g. a Web Worker script, which reports as "other") carries no input.
        if (u.origin === location.origin && /^\/_astro\/[^?#]+\.js$/.test(u.pathname) && !u.search) continue;
      } catch {
        /* count it */
      }
      count++;
      onChange(count);
    }
  });
  obs.observe({ type: "resource", buffered: false });
  return () => {
    obs.disconnect();
    window.removeEventListener("keydown", arm, opts);
    window.removeEventListener("input", arm, opts);
    window.removeEventListener("paste", arm, opts);
    window.removeEventListener("pointerdown", arm, opts);
  };
}
