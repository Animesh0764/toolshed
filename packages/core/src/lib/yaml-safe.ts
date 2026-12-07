type YamlMod = typeof import("yaml");

/**
 * YAML.stringify that is verified to read back as the same value (under both YAML 1.1 and 1.2).
 * Block scalars are nicer to read, but some strings (a whitespace-only first line, keep-chomped
 * trailing newlines once the document's final newline is trimmed) don't survive them, so those
 * documents fall back to quoted strings.
 */
export function stringifySafe(YAML: YamlMod, value: unknown, opts: { indent?: number; trim?: boolean } = {}): string {
  const make = (blockQuote: boolean) => {
    const s = YAML.stringify(value, { indent: opts.indent ?? 2, version: "1.1", lineWidth: 0, blockQuote });
    return opts.trim ? s.replace(/\n$/, "") : s;
  };
  const same = (text: string) => {
    const want = JSON.stringify(value);
    // Also require it to survive losing trailing whitespace, as happens in copy and paste.
    return [text, text.trimEnd()].every((t) =>
      ["1.1", "1.2"].every((version) => JSON.stringify(YAML.parse(t, { version: version as "1.1" | "1.2" })) === want),
    );
  };
  const pretty = make(true);
  return same(pretty) ? pretty : make(false);
}
