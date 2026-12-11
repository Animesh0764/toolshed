import type { FieldInfo } from "@toolshed/core";
import { useId, useState } from "react";
import { CodeArea } from "./CodeArea";

export interface AutoFormProps {
  fields: FieldInfo[];
  values: Record<string, unknown>;
  onChange: (name: string, value: unknown) => void;
  primary?: string;
  /** Render only these fields (by name). */
  only?: string[];
  exclude?: string[];
  /** 1-based line of the current error, marked in the primary code field. */
  errorLine?: number;
}

const label = (f: FieldInfo) => f.meta.label ?? f.description ?? f.name;

function visible(f: FieldInfo, values: Record<string, unknown>): boolean {
  const cond = f.meta.showWhen;
  if (!cond) return true;
  return Object.entries(cond).every(([k, allowed]) => allowed.includes(values[k]));
}

export function AutoForm({ fields, values, onChange, primary, only, exclude, errorLine }: AutoFormProps) {
  const shown = fields.filter((f) => (!only || only.includes(f.name)) && !exclude?.includes(f.name) && visible(f, values));
  return (
    <div className="flex flex-col gap-3">
      {shown.map((f) => (
        <Field
          key={f.name}
          field={f}
          value={values[f.name]}
          onChange={(v) => onChange(f.name, v)}
          isPrimary={f.name === primary}
          errorLine={f.name === primary ? errorLine : undefined}
        />
      ))}
    </div>
  );
}

function Field({
  field: f,
  value,
  onChange,
  isPrimary,
  errorLine,
}: {
  field: FieldInfo;
  value: unknown;
  onChange: (v: unknown) => void;
  isPrimary: boolean;
  errorLine?: number | undefined;
}) {
  const id = useId();
  const common = { id, name: f.name, "aria-describedby": undefined as string | undefined };

  if (f.meta.widget === "file") return <FileField id={id} field={f} value={value} onChange={onChange} isPrimary={isPrimary} />;

  if (f.kind === "boolean") {
    const on = Boolean(value);
    return (
      <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-3 text-[13px]">
        <span className="text-dim">{label(f)}</span>
        <button
          {...common}
          type="button"
          role="switch"
          aria-checked={on}
          onClick={() => onChange(!on)}
          className={`hit relative h-[18px] w-8 shrink-0 rounded-full border transition-colors duration-150 ${on ? "border-accent bg-accent" : "border-line-strong bg-input"}`}
        >
          <span
            className={`absolute left-0 top-[2px] h-3 w-3 rounded-full bg-fg transition-transform duration-150 ${on ? "translate-x-[15px]" : "translate-x-[2px]"}`}
          />
        </button>
      </label>
    );
  }

  // Segmented control only when the options are few and short; otherwise a select.
  if (f.kind === "enum" && (f.options?.length ?? 0) <= 4 && (f.options ?? []).join("").length <= 24) {
    return (
      <fieldset className="flex items-center justify-between gap-3 text-[13px]">
        <legend className="sr-only">{label(f)}</legend>
        <span className="text-dim" aria-hidden>
          {label(f)}
        </span>
        <div className="inline-flex rounded-md border border-line bg-input p-0.5">
          {f.options?.map((o) => (
            <label
              key={o}
              className={`cursor-pointer rounded px-2 py-0.5 font-mono text-[12px] transition-colors duration-150 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus ${value === o ? "bg-hover text-fg" : "text-dim hover:text-fg"}`}
            >
              <input
                type="radio"
                className="sr-only"
                name={`${id}-${f.name}`}
                value={o}
                checked={value === o}
                onChange={() => onChange(o)}
              />
              {o}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[12px] text-dim">
        {label(f)}
        {f.meta.secret && <span className="ml-1.5 text-faint">· secret, never stored</span>}
      </label>
      {f.kind === "enum" ? (
        <select {...common} className="input" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
          {f.options?.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : f.kind === "number" ? (
        <input
          {...common}
          type="number"
          className="input w-32 font-mono"
          value={value === undefined ? "" : String(value)}
          min={f.min}
          max={f.max}
          step={f.integer ? 1 : "any"}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        />
      ) : f.kind === "string-array" && f.options ? (
        <fieldset id={id} aria-label={label(f)} className="m-0 flex min-w-0 flex-wrap gap-1 border-0 p-0">
          {f.options.map((o) => {
            const list = (value as string[] | undefined) ?? [];
            const on = list.includes(o);
            return (
              <button
                key={o}
                type="button"
                aria-pressed={on}
                className={`rounded-md border px-2 py-0.5 font-mono text-[12px] ${on ? "border-accent bg-accent-dim text-fg" : "border-line text-dim hover:text-fg"}`}
                onClick={() => onChange(on ? list.filter((x) => x !== o) : f.options?.filter((x) => x === o || list.includes(x)))}
              >
                {o}
              </button>
            );
          })}
        </fieldset>
      ) : f.kind === "string-array" ? (
        <TagInput id={id} value={(value as string[] | undefined) ?? []} onChange={onChange} />
      ) : f.kind === "json" ? (
        <JsonField id={id} value={value} onChange={onChange} />
      ) : f.meta.widget === "code" ? (
        <CodeArea
          {...common}
          className={isPrimary ? "min-h-[240px] lg:min-h-[320px]" : "min-h-[180px]"}
          placeholder={f.meta.placeholder}
          value={String(value ?? "")}
          onChange={onChange}
          errorLine={errorLine}
          data-primary={isPrimary || undefined}
        />
      ) : f.meta.widget !== "text" && (isPrimary || f.meta.widget === "textarea") ? (
        <textarea
          {...common}
          className={`input resize-y font-mono leading-[1.55] ${isPrimary ? "min-h-[240px] lg:min-h-[320px]" : "min-h-[76px]"}`}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          placeholder={f.meta.placeholder}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          data-primary={isPrimary || undefined}
        />
      ) : (
        <input
          {...common}
          type="text"
          className={`input font-mono ${isPrimary ? "h-11 px-3 text-[15px]" : ""}`}
          spellCheck={false}
          autoComplete="off"
          placeholder={f.meta.placeholder}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          data-primary={isPrimary || undefined}
        />
      )}
    </div>
  );
}

function TagInput({ id, value, onChange }: { id: string; value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const parts = draft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length) onChange([...value, ...parts.filter((p) => !value.includes(p))]);
    setDraft("");
  };
  return (
    <div className="input flex flex-wrap items-center gap-1 py-1">
      {value.map((t) => (
        <span
          key={t}
          className="inline-flex items-center gap-1 rounded border border-line bg-elev px-1.5 py-px font-mono text-[12px]"
        >
          {t}
          <button
            type="button"
            aria-label={`Remove ${t}`}
            className="hit text-faint hover:text-fg"
            onClick={() => onChange(value.filter((x) => x !== t))}
          >
            ×
          </button>
        </span>
      ))}
      <input
        id={id}
        className="min-w-[8ch] flex-1 bg-transparent py-0.5 font-mono text-[13px] outline-none"
        value={draft}
        placeholder={value.length ? "" : "Type and press Enter"}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add();
          } else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
        }}
      />
    </div>
  );
}

function JsonField({ id, value, onChange }: { id: string; value: unknown; onChange: (v: unknown) => void }) {
  const [text, setText] = useState(() => (value === undefined ? "" : JSON.stringify(value, null, 2)));
  const [bad, setBad] = useState(false);
  return (
    <textarea
      id={id}
      className={`input min-h-[76px] font-mono ${bad ? "border-err" : ""}`}
      spellCheck={false}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        try {
          onChange(e.target.value.trim() ? JSON.parse(e.target.value) : undefined);
          setBad(false);
        } catch {
          setBad(true);
        }
      }}
    />
  );
}

/** Base64 without a data: prefix; chunked so large files don't overflow the call stack. */
async function readBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const approxBytes = (b64: string) => Math.floor((b64.replace(/=+$/, "").length * 3) / 4);

export function formatSize(n: number): string {
  if (n < 1000) return `${n} B`;
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)} kB`;
  return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
}

/**
 * File picker + drop zone. Values are base64 strings (one, or a list for array fields), so the tool's
 * run() stays pure and the same input works in the CLI and MCP. Names are display-only.
 */
function FileField({
  id,
  field: f,
  value,
  onChange,
  isPrimary,
}: {
  id: string;
  field: FieldInfo;
  value: unknown;
  onChange: (v: unknown) => void;
  isPrimary: boolean;
}) {
  const multiple = f.kind === "string-array";
  const list = multiple ? ((value as string[] | undefined) ?? []) : typeof value === "string" && value ? [value] : [];
  const [names, setNames] = useState<{ b64: string; name: string }[]>([]);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameOf = (b64: string, i: number) =>
    names.find((n) => n.b64 === b64)?.name ?? (multiple ? `Example file ${i + 1}` : "Example file");

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const read = await Promise.all([...files].map(async (file) => ({ b64: await readBase64(file), name: file.name })));
      setNames((prev) => [...prev, ...read]);
      onChange(multiple ? [...list, ...read.map((r) => r.b64)] : read[0]?.b64);
    } finally {
      setBusy(false);
    }
  };
  const move = (i: number, d: -1 | 1) => {
    const next = [...list];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    onChange(next);
  };
  const remove = (i: number) => onChange(multiple ? list.filter((_, k) => k !== i) : "");

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[12px] text-dim">
        {label(f)}
      </label>
      <label
        className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed px-4 text-center text-[13px] transition-colors duration-150 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus ${isPrimary ? "min-h-[120px]" : "min-h-[72px]"} ${over ? "border-accent bg-accent-dim" : "border-line-strong bg-input hover:border-accent"}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void add(e.dataTransfer.files);
        }}
      >
        <input
          id={id}
          name={f.name}
          type="file"
          className="sr-only"
          accept={f.meta.accept}
          multiple={multiple}
          data-primary={isPrimary || undefined}
          onChange={(e) => {
            void add(e.target.files);
            e.target.value = "";
          }}
        />
        <span className="text-fg">{busy ? "Reading…" : `Drop ${multiple ? "files" : "a file"} here or click to choose`}</span>
        <span className="text-[12px] text-faint">Read on your device, never uploaded</span>
      </label>
      {list.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {list.map((b64, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: the same file may be listed twice
              key={i}
              data-file-item
              className="flex items-center gap-2 rounded-md border border-line bg-elev px-2.5 py-1.5 text-[13px]"
            >
              {multiple && <span className="w-5 font-mono text-[12px] text-faint">{i + 1}</span>}
              <span className="min-w-0 flex-1 truncate">{nameOf(b64, i)}</span>
              <span className="font-mono text-[12px] text-faint">{formatSize(approxBytes(b64))}</span>
              {multiple && (
                <>
                  <button
                    type="button"
                    className="hit relative px-1 text-dim hover:text-fg disabled:opacity-30"
                    aria-label="Move up"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="hit relative px-1 text-dim hover:text-fg disabled:opacity-30"
                    aria-label="Move down"
                    disabled={i === list.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </button>
                </>
              )}
              <button
                type="button"
                className="hit relative px-1 text-dim hover:text-err"
                aria-label={`Remove ${nameOf(b64, i)}`}
                onClick={() => remove(i)}
              >
                ×
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
