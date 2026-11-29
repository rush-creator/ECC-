/**
 * 03 · Filter, combine and count inside the sandbox. Use these before returning
 * so only a count and a handful of relevant rows travel back to the model.
 */

export type Summary<T> = { count: number; rows: T[] };

/** Filter + project + keep the first `limit` rows (default 5), always with the full count. */
export function summarize<T, R = T>(
  rows: readonly T[],
  opts: { where?: (row: T) => boolean; select?: (row: T) => R; limit?: number } = {},
): Summary<R> {
  const matched = opts.where ? rows.filter(opts.where) : [...rows];
  const select = opts.select ?? ((r: T) => r as unknown as R);
  return { count: matched.length, rows: matched.slice(0, opts.limit ?? 5).map(select) };
}

/** Count rows per key, most frequent first. */
export function countBy<T>(rows: readonly T[], key: (row: T) => string | number | null | undefined, limit = 5): Array<{ key: string; count: number }> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const k = String(key(row) ?? '(none)');
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([k, count]) => ({ key: k, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit);
}

/** Group rows by key. */
export function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = groups.get(k);
    if (list) list.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

/** Top `n` rows by a numeric score (descending). */
export function topN<T>(rows: readonly T[], n: number, score: (row: T) => number): T[] {
  return [...rows].sort((a, b) => score(b) - score(a)).slice(0, n);
}

/** Keep only the listed fields of an object. */
export function pick<T extends object, K extends keyof T>(obj: T, keys: readonly K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const k of keys) if (k in obj) out[k] = obj[k];
  return out;
}

/** Join two row sets on a key (inner join). */
export function joinBy<A, B>(left: readonly A[], right: readonly B[], leftKey: (a: A) => string, rightKey: (b: B) => string): Array<A & B> {
  const index = new Map(right.map((b) => [rightKey(b), b] as const));
  const out: Array<A & B> = [];
  for (const a of left) {
    const b = index.get(leftKey(a));
    if (b) out.push({ ...a, ...b });
  }
  return out;
}
