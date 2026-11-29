/**
 * 04 · Loops in code. Polling, retries and conditions run inside the sandbox, so
 * each wait or retry does not round-trip through the model.
 */

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export type RetryOptions = {
  attempts?: number;
  baseDelayMs?: number;
  factor?: number;
  maxDelayMs?: number;
  retryIf?: (err: Error, attempt: number) => boolean;
};

/** Retry with exponential backoff. Throws the last error once attempts run out. */
export async function retry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const attempts = opts.attempts ?? 3;
  let delay = opts.baseDelayMs ?? 500;
  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err as Error;
      if (attempt === attempts || (opts.retryIf && !opts.retryIf(lastError, attempt))) break;
      await sleep(delay);
      delay = Math.min(delay * (opts.factor ?? 2), opts.maxDelayMs ?? 10_000);
    }
  }
  throw lastError ?? new Error('retry: no attempts made');
}

export type PollOptions<T> = {
  until: (value: T) => boolean;
  intervalMs?: number;
  timeoutMs?: number;
};

/** Call `fn` every `intervalMs` until `until(value)` holds; returns that value. */
export async function poll<T>(fn: () => Promise<T>, opts: PollOptions<T>): Promise<T> {
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
  for (;;) {
    const value = await fn();
    if (opts.until(value)) return value;
    if (Date.now() + (opts.intervalMs ?? 1000) > deadline) {
      throw new Error(`poll: condition not met within ${opts.timeoutMs ?? 60_000}ms`);
    }
    await sleep(opts.intervalMs ?? 1000);
  }
}

/** Map with bounded concurrency (default 4) so fan-out stays polite to servers. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Follow a cursor-paginated tool until exhausted (or `maxPages`). */
export async function paginate<P extends { nextCursor?: string | null }, R>(
  fetchPage: (cursor: string | undefined) => Promise<P>,
  rowsOf: (page: P) => R[],
  maxPages = 100,
): Promise<R[]> {
  const out: R[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const res = await fetchPage(cursor);
    out.push(...rowsOf(res));
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return out;
}
