import { type FieldInfo, isSecretField, primaryOutput, type RunResult, runTool } from "@toolshed/core";
import { loadTool } from "@toolshed/core/registry";
import { useCallback, useEffect, useRef, useState } from "react";
import { AutoForm } from "./AutoForm";
import { cliCommand, mcpExample } from "./lib/cli-command";
import { takeHandoff } from "./lib/handoff";
import { EXCLUDED_PATHS, startNetCounter } from "./lib/net-counter";
import { decodeShare, encodeShare, hasShare, SHARE_MAX_BYTES } from "./lib/share";
import { pushRecent, storage, toggleFavorite } from "./lib/storage";
import { runInWorker } from "./lib/worker-runner";
import { ErrorView, OutputView } from "./OutputView";
import { Badge, CopyButton, copyText, Kbd } from "./Primitives";

/** The slice of tool metadata the island needs (keep props small: they're serialized into the HTML). */
export interface WorkspaceTool {
  id: string;
  name: string;
  aliases: string[];
  primary?: string;
  sensitive: boolean;
  heavy: boolean;
  runtime: "pure" | "network" | "browser";
  examples: { name: string; input: unknown }[];
}

export interface ToolWorkspaceProps {
  tool: WorkspaceTool;
  fields: FieldInfo[];
  /** Output of examples[0] (or initialInput), computed at build time so the page has real content before JS runs. */
  initialResult?: RunResult;
  /** Pre-filled input for pages about one specific value (e.g. /cron/every-5-minutes/). Wins over saved input. */
  initialInput?: Record<string, unknown>;
}

type Values = Record<string, unknown>;

function withDefaults(fields: FieldInfo[], input: unknown): Values {
  const v: Values = {};
  for (const f of fields) if (f.default !== undefined) v[f.name] = f.default;
  return { ...v, ...(typeof input === "object" && input ? (input as Values) : {}) };
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function ToolWorkspace({ tool, fields, initialResult, initialInput }: ToolWorkspaceProps) {
  const [values, setValues] = useState<Values>(() => withDefaults(fields, initialInput ?? tool.examples[0]?.input));
  const [result, setResult] = useState<RunResult | undefined>(initialResult);
  const [busy, setBusy] = useState(false);
  const [requests, setRequests] = useState(0);
  const [panel, setPanel] = useState<"none" | "cli" | "share">("none");
  // -1: the page supplied its own input (no example selected).
  const [exampleIdx, setExampleIdx] = useState(initialInput ? -1 : 0);
  const [fav, setFav] = useState(false);
  const [toast, setToast] = useState<string>();
  // Server render says "Ctrl"; the client switches to ⌘ after hydration (avoids a mismatch).
  const [mod, setMod] = useState("Ctrl");
  useEffect(() => setMod(isMac() ? "⌘" : "Ctrl"), []);
  const runId = useRef(0);
  const abortRef = useRef<AbortController>(undefined);
  const mounted = useRef(false);
  const lastStarted = useRef<Values>(undefined);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(undefined), 1400);
  }, []);

  const run = useCallback(
    async (input: Values) => {
      const id = ++runId.current;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setBusy(true);
      let r: RunResult;
      if (tool.heavy && typeof Worker !== "undefined") {
        r = await runInWorker(tool.id, input, ac.signal);
      } else {
        const t = await loadTool(tool.id);
        if (!t || id !== runId.current) return;
        r = await runTool(t, input, {
          signal: ac.signal,
          ...(tool.runtime === "network" ? { fetch: globalThis.fetch.bind(globalThis) } : {}),
        });
      }
      if (id !== runId.current) return; // a newer run superseded this one
      setResult(r);
      setBusy(false);
    },
    [tool.id, tool.runtime, tool.heavy],
  );

  // Mount: share fragment → saved input → example. Then record recents and start the request counter.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once on mount by design
  useEffect(() => {
    let cancelled = false;
    const start = (initial: Values) => {
      if (cancelled) return;
      lastStarted.current = initial; // the live-mode effect skips this exact object: no double run
      setValues(initial);
      mounted.current = true;
      run(initial);
    };
    const handoff = takeHandoff(tool.id);
    if (handoff) {
      setExampleIdx(-1);
      start(withDefaults(fields, handoff));
    } else if (hasShare(location.hash)) {
      decodeShare(location.hash).then((shared) => start(shared === undefined ? values : withDefaults(fields, shared)));
    } else {
      const saved = tool.sensitive || initialInput ? null : storage.get<Values | null>(`input:${tool.id}`, null);
      start(saved ? withDefaults(fields, saved) : values);
    }
    setFav(storage.get<string[]>("favorites", []).includes(tool.id));
    pushRecent(tool.id);
    const stop = startNetCounter(setRequests);
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  // Live mode: debounce 150 ms. Heavy tools run in a Worker (killed when superseded), with a longer debounce.
  useEffect(() => {
    if (!mounted.current || values === lastStarted.current) return;
    if (!tool.sensitive) storage.set(`input:${tool.id}`, values);
    const h = setTimeout(() => run(values), tool.heavy ? 400 : 150);
    return () => clearTimeout(h);
  }, [values, run, tool.heavy, tool.sensitive, tool.id]);

  const setField = (name: string, v: unknown) => setValues((prev) => ({ ...prev, [name]: v }));

  const loadExample = useCallback(
    (i: number) => {
      const ex = tool.examples[i];
      if (!ex) return;
      setExampleIdx(i);
      setValues(withDefaults(fields, ex.input));
    },
    [tool.examples, fields],
  );

  const clear = useCallback(() => {
    // Wipe every text buffer (for sensitive tools this includes secrets), keep option defaults.
    setValues((prev) => {
      const next = { ...prev };
      for (const f of fields) {
        if (f.meta.widget === "file") next[f.name] = f.kind === "string-array" ? [] : "";
        else if (f.kind === "string") next[f.name] = f.default ?? "";
      }
      return next;
    });
    if (tool.sensitive) setResult(undefined);
    (document.querySelector("[data-primary]") as HTMLElement | null)?.focus();
  }, [fields, tool.sensitive]);

  const primaryText = result?.ok ? (primaryOutput(result.output) ?? JSON.stringify(result.output, null, 2)) : undefined;

  const copyShare = useCallback(async () => {
    const url = `${location.origin}${location.pathname}#${await encodeShare(values)}`;
    if (new TextEncoder().encode(url).length > SHARE_MAX_BYTES)
      return flash("Input too large to share (8 KB max after compression)");
    flash((await copyText(url)) ? "Share link copied" : "Copy failed");
  }, [values, flash]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === "enter") {
        e.preventDefault();
        run(values);
      } else if (e.shiftKey && k === "c" && primaryText !== undefined && !window.getSelection()?.toString()) {
        e.preventDefault();
        copyText(primaryText).then((ok) => flash(ok ? "Output copied" : "Copy failed"));
      } else if (e.shiftKey && k === "e") {
        e.preventDefault();
        loadExample((exampleIdx + 1) % tool.examples.length);
      } else if (e.shiftKey && k === "x") {
        e.preventDefault();
        clear();
      } else if (e.shiftKey && k === "s" && !tool.sensitive) {
        e.preventDefault();
        copyShare();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [values, run, primaryText, loadExample, exampleIdx, tool.examples.length, clear, copyShare, tool.sensitive, flash]);

  const primaryField = fields.find((f) => f.name === tool.primary);
  const optionFields = fields.filter((f) => f.name !== tool.primary);

  return (
    <div className="workspace overflow-hidden rounded-lg border border-line bg-elev" data-tool={tool.id}>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <label className="sr-only" htmlFor="example-select">
          Load example
        </label>
        <select
          id="example-select"
          className="input h-7 w-auto py-0 text-[12px]"
          value={exampleIdx}
          onChange={(e) => loadExample(Number(e.target.value))}
        >
          {exampleIdx === -1 && (
            <option value={-1} disabled>
              Examples…
            </option>
          )}
          {tool.examples.map((ex, i) => (
            <option key={ex.name} value={i}>
              Example: {ex.name}
            </option>
          ))}
        </select>
        <button type="button" className="btn-ghost" onClick={clear} title={`Clear input (${mod}⇧X)`}>
          Clear
        </button>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            className="btn-ghost"
            aria-pressed={fav}
            onClick={() => setFav(toggleFavorite(tool.id))}
            title="Favorite"
          >
            {fav ? "★ Favorited" : "☆ Favorite"}
          </button>
          <button
            type="button"
            className="btn-ghost"
            aria-expanded={panel === "share"}
            onClick={() => (tool.sensitive ? setPanel(panel === "share" ? "none" : "share") : copyShare())}
            title={tool.sensitive ? "Sharing is off for tools that handle secrets" : `Copy share link (${mod}⇧S)`}
          >
            Share
          </button>
          <button
            type="button"
            className="btn-ghost"
            aria-expanded={panel === "cli"}
            onClick={() => setPanel(panel === "cli" ? "none" : "cli")}
          >
            CLI / MCP
          </button>
          <button type="button" className="btn-primary" onClick={() => run(values)} title={`Run (${mod}↵)`}>
            Run <Kbd>{mod}↵</Kbd>
          </button>
        </div>
      </div>

      {panel === "share" && tool.sensitive && (
        <div className="flex flex-wrap items-center gap-3 border-b border-line bg-warn-dim px-3 py-2 text-[13px]">
          <span className="text-warn">
            The link puts your input (including any secrets) in the URL. Only the fragment is used, so it never reaches a server,
            but anyone you send it to can read it.
          </span>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              copyShare();
              setPanel("none");
            }}
          >
            Share anyway (contains your input)
          </button>
        </div>
      )}
      {panel === "cli" && (
        <div className="grid gap-3 border-b border-line px-3 py-3 text-[13px] lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-dim">Terminal</span>
              <CopyButton text={cliCommand(tool.id, tool.aliases[0], tool.primary, fields, values)} />
            </div>
            <pre className="code-block">{cliCommand(tool.id, tool.aliases[0], tool.primary, fields, values)}</pre>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-dim">
                MCP (Claude Code, Cursor) ·{" "}
                <a className="link" href="/agents/">
                  setup
                </a>
              </span>
              <CopyButton text={mcpExample(tool.id, values, fields)} />
            </div>
            <pre className="code-block">{mcpExample(tool.id, values, fields)}</pre>
          </div>
          {fields.some((f) => isSecretField(f) && values[f.name]) && (
            <p className="text-[12px] text-faint lg:col-span-2">
              Secrets are replaced with environment variables. They are never put in the command.
            </p>
          )}
        </div>
      )}

      {/* Panes */}
      <div className="grid lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4 border-line p-3 lg:border-r">
          {primaryField && (
            <AutoForm
              fields={[primaryField]}
              values={values}
              onChange={setField}
              primary={tool.primary}
              errorLine={result && !result.ok ? result.error.line : undefined}
            />
          )}
          {optionFields.length > 0 && (
            <div className={`flex flex-col gap-3 ${primaryField ? "border-t border-line pt-3" : ""}`}>
              <AutoForm fields={optionFields} values={values} onChange={setField} primary={tool.primary} />
            </div>
          )}
        </div>
        <div className={`min-h-[320px] min-w-0 p-3 transition-opacity duration-150 ${busy ? "opacity-70" : ""}`} aria-busy={busy}>
          <h2 className="sr-only">Output</h2>
          {result === undefined ? (
            <p className="text-[13px] text-faint">Output appears here as you type.</p>
          ) : result.ok ? (
            <OutputView output={result.output} />
          ) : (
            <ErrorView error={result.error} />
          )}
        </div>
      </div>

      {/* Status bar */}
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-3 py-1.5 text-[12px] text-dim">
        {tool.runtime === "network" ? (
          <Badge tone="warn">makes a request to the URL you enter</Badge>
        ) : (
          <Badge tone="ok">runs locally</Badge>
        )}
        {tool.sensitive && (
          <Badge tone="accent" title="Nothing you type is saved, and sharing is off by default.">
            Paste-safe
          </Badge>
        )}
        <span
          className="font-mono"
          data-testid="net-counter"
          title={`Network requests (fetch/XHR/beacon) since your first input on this page. Code chunks for the tool itself aren't data requests. Excludes ${EXCLUDED_PATHS.join(", ")}, which contains no input.`}
        >
          <span className={requests === 0 ? "text-ok" : "text-warn"}>{requests}</span> requests
        </span>
        {result && <span className="font-mono">{result.ms < 1 ? "<1" : result.ms.toFixed(1)} ms</span>}
        <span className="ml-auto hidden gap-3 sm:flex">
          <span>
            <Kbd>{mod}⇧C</Kbd> copy
          </span>
          <span>
            <Kbd>{mod}⇧E</Kbd> next example
          </span>
          <span>
            <Kbd>{mod}K</Kbd> tools
          </span>
        </span>
      </div>
      {toast && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md border border-line bg-elev px-3 py-1.5 text-[13px] shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
