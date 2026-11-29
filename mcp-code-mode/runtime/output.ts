/**
 * 03 · The last line of defence before anything reaches the model: whatever a
 * script returns is reduced to a count plus at most `maxRows` rows, long strings
 * are clipped and nesting is bounded. Raw datasets never pass through unfiltered.
 */
export type SummaryOptions = { maxRows: number; maxString?: number; maxDepth?: number };

export type RowSummary = { count: number; rows: unknown[]; omitted?: number };

export function summarizeForModel(value: unknown, opts: SummaryOptions): unknown {
  if (Array.isArray(value)) {
    const summary: RowSummary = { count: value.length, rows: value.slice(0, opts.maxRows).map((v) => shrink(v, opts, 1)) };
    if (value.length > opts.maxRows) summary.omitted = value.length - opts.maxRows;
    return summary;
  }
  return shrink(value, opts, 0);
}

function shrink(v: unknown, opts: SummaryOptions, depth: number): unknown {
  const maxString = opts.maxString ?? 400;
  const maxDepth = opts.maxDepth ?? 6;
  if (v === undefined) return null;
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string') return v.length > maxString ? `${v.slice(0, maxString)}…(+${v.length - maxString} chars)` : v;
  if (typeof v !== 'object' || v === null) return v;
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Error) return { error: v.message };
  if (depth >= maxDepth) return Array.isArray(v) ? `[array(${v.length})]` : '[object]';
  if (v instanceof Map) return shrink(Object.fromEntries(v), opts, depth);
  if (v instanceof Set) return shrink([...v], opts, depth);
  if (Array.isArray(v)) {
    const head = v.slice(0, opts.maxRows).map((x) => shrink(x, opts, depth + 1));
    return v.length > opts.maxRows ? [...head, `…${v.length - opts.maxRows} more`] : head;
  }
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, shrink(x, opts, depth + 1)]));
}

/** Hard cap on the serialized size, applied by the host after summarizing. */
export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n…[truncated ${text.length - max} chars]` : text;
}
