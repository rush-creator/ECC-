#!/usr/bin/env node
/**
 * Execute code against MCP tools in the sandbox.
 *
 *   node bin/run.ts workspace/my-task.ts            # run a file (must be inside mcp-code-mode/)
 *   node bin/run.ts --code "export default async () => 1 + 1"
 *   cat script.ts | node bin/run.ts -               # read from stdin
 *
 * Options: --timeout <ms>  --memory <mb>  --max-rows <n>  --config <path>
 *
 * The script's default export (value or async function) is the result. Only a
 * summary (count + at most --max-rows rows) is printed; private values appear as tokens.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT, loadConfig } from '../runtime/config.ts';
import { runSandboxed } from '../runtime/sandbox.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    code: { type: 'string' },
    timeout: { type: 'string' },
    memory: { type: 'string' },
    'max-rows': { type: 'string' },
    config: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help || (!values.code && positionals.length === 0)) {
  console.log('usage: node bin/run.ts <script.ts | -> [--code "<ts>"] [--timeout ms] [--memory mb] [--max-rows n] [--config path]');
  process.exit(values.help ? 0 : 2);
}

function inlineScript(source: string): string {
  const dir = path.join(ROOT, 'workspace', '.runs');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `run-${randomBytes(4).toString('hex')}.ts`);
  writeFileSync(file, source);
  return file;
}

const num = (v: string | undefined): number | undefined => (v === undefined ? undefined : Number(v));

try {
  const config = loadConfig(values.config);
  let script: string;
  if (values.code !== undefined) script = inlineScript(values.code);
  else if (positionals[0] === '-') script = inlineScript(readFileSync(0, 'utf8'));
  else script = path.resolve(positionals[0]);

  const report = await runSandboxed(script, config, {
    timeoutMs: num(values.timeout),
    memoryMb: num(values.memory),
    maxRows: num(values['max-rows']),
  });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
} catch (err) {
  console.error(`[mcp-code-mode] ${(err as Error).message}`);
  process.exit(2);
}
