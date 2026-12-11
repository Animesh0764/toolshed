/**
 * Pass an input from the homepage paste box to a tool page. It lives in sessionStorage (this tab only)
 * for one navigation and is deleted as soon as the tool page reads it, so nothing outlives the visit,
 * and the value never goes into the URL, history or a server.
 */
const KEY = "ts:handoff";

export function giveHandoff(id: string, input: Record<string, unknown>): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id, input, at: Date.now() }));
  } catch {
    /* storage blocked: the tool page just opens with its example */
  }
}

export function takeHandoff(id: string): Record<string, unknown> | undefined {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return undefined;
    sessionStorage.removeItem(KEY);
    const h = JSON.parse(raw) as { id: string; input: Record<string, unknown>; at: number };
    // Only for the tool it was meant for, and only right after the click.
    return h.id === id && Date.now() - h.at < 60_000 ? h.input : undefined;
  } catch {
    return undefined;
  }
}
