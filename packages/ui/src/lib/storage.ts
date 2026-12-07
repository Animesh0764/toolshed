const NS = "ts:v1:";

export const storage = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(NS + key);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(NS + key, JSON.stringify(value));
    } catch {
      /* quota or disabled storage: ignore */
    }
  },
  remove(key: string): void {
    try {
      localStorage.removeItem(NS + key);
    } catch {
      /* ignore */
    }
  },
  clearAll(): void {
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith(NS)) localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

export function pushRecent(id: string): void {
  const recents = storage.get<string[]>("recents", []).filter((x) => x !== id);
  storage.set("recents", [id, ...recents].slice(0, 20));
}

export function toggleFavorite(id: string): boolean {
  const favs = storage.get<string[]>("favorites", []);
  const on = !favs.includes(id);
  storage.set("favorites", on ? [id, ...favs] : favs.filter((x) => x !== id));
  return on;
}
