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
