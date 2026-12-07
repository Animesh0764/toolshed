import { type TextareaHTMLAttributes, useEffect, useMemo, useRef } from "react";

export interface CodeAreaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> {
  value: string;
  onChange: (v: string) => void;
  /** 1-based line to mark (e.g. a parse error). */
  errorLine?: number;
}

const LINE_PX = 13 * 1.55; // font-size 13px × line-height 1.55, matches the .input textarea metrics

/**
 * A plain <textarea> with a line-number gutter and an error-line marker. It stays a native textarea
 * (undo, IME, screen readers, autofill and Playwright `fill` all just work) and costs ~1 KB instead
 * of the ~120 KB CodeMirror would add.
 */
export function CodeArea({ value, onChange, errorLine, className = "", ...rest }: CodeAreaProps) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => {
    let n = 1;
    for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) === 10) n++;
    return n;
  }, [value]);

  useEffect(() => {
    const el = ta.current;
    const g = gutter.current;
    if (!el || !g) return;
    const sync = () => {
      g.scrollTop = el.scrollTop;
    };
    el.addEventListener("scroll", sync, { passive: true });
    return () => el.removeEventListener("scroll", sync);
  }, []);

  return (
    <div className={`input code-area relative flex p-0 ${className}`}>
      <div
        ref={gutter}
        aria-hidden="true"
        className="select-none overflow-hidden border-line border-r py-[7px] pr-2 pl-2 text-right font-mono text-[13px] text-faint leading-[1.55] tabular-nums"
        style={{ minWidth: `${String(lines).length + 2}ch` }}
      >
        {Array.from({ length: Math.min(lines, 20000) }, (_, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: line numbers are positional
            key={i}
            className={i + 1 === errorLine ? "text-err" : undefined}
            style={{ height: LINE_PX }}
          >
            {i + 1 === errorLine ? `▸${i + 1}` : i + 1}
          </div>
        ))}
      </div>
      <textarea
        ref={ta}
        {...rest}
        className="min-h-[inherit] flex-1 resize-none whitespace-pre bg-transparent px-2.5 py-[7px] font-mono text-[13px] leading-[1.55] outline-none"
        wrap="off"
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={errorLine ? true : undefined}
      />
    </div>
  );
}
