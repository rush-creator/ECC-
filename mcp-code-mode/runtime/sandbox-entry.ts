/**
 * Child-process entry point. Imports the user's script, runs its default export,
 * summarizes the result (count + max N rows) and hands it to the host over IPC.
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { summarizeForModel } from './output.ts';
import type { SandboxToHost } from './types.ts';

const script = process.argv[2];
const ROOT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') + path.sep;
const ROOT_URL = pathToFileURL(ROOT_PATH).href;
const maxRows = Number(process.env.MCP_CODE_MODE_MAX_ROWS ?? 5);

function send(msg: SandboxToHost): Promise<void> {
  return new Promise((resolve) => {
    if (typeof process.send !== 'function') {
      process.stdout.write(`${JSON.stringify(msg)}\n`);
      resolve();
      return;
    }
    process.send(msg, undefined, {}, () => resolve());
  });
}

let message: SandboxToHost;
try {
  if (!script) throw new Error('no script given');
  const mod = (await import(pathToFileURL(script).href)) as { default?: unknown };
  let value = mod.default;
  if (typeof value === 'function') value = await (value as () => unknown)();
  message = { type: 'result', value: summarizeForModel(value, { maxRows }) };
} catch (err) {
  const e = err as Error;
  message = {
    type: 'error',
    message: String(e?.message ?? e),
    // Keep a few frames, without the repeated message line or absolute paths.
    stack:
      typeof e?.stack === 'string'
        ? e.stack
            .split('\n')
            .filter((l) => /^\s+at /.test(l) && !l.includes('sandbox-entry.ts') && !l.includes('node:internal'))
            .slice(0, 4)
            .map((l) => l.split(ROOT_URL).join('').split(ROOT_PATH).join(''))
            .join('\n') || undefined
        : undefined,
  };
}
await send(message);
process.exit(0);
