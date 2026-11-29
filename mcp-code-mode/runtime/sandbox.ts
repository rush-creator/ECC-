/**
 * Runs a script in an isolated child process:
 *   - Node permission model: reads limited to runtime/, servers/, skills/, workspace/;
 *     writes only to workspace/; no child processes, workers or addons
 *   - network modules and fetch removed (sandbox-preload.ts)
 *   - empty environment (no API keys reach the sandbox)
 *   - wall-clock timeout (SIGKILL) and V8 heap cap (--max-old-space-size)
 * Tool calls arrive over IPC and are served by ToolHost with the privacy vault.
 */
import { fork } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, stateDir, type CodeModeConfig } from './config.ts';
import { ToolHost } from './host.ts';
import { clip, summarizeForModel } from './output.ts';
import { PrivacyVault } from './privacy.ts';
import type { HostToSandbox, SandboxToHost } from './types.ts';

export type RunReport = {
  ok: boolean;
  result?: unknown;
  error?: string;
  logs?: string;
  stats: { toolCalls: number; durationMs: number; maskedValues: number };
};

export type RunOverrides = Partial<Pick<CodeModeConfig['sandbox'], 'timeoutMs' | 'memoryMb' | 'maxRows'>>;

function permissionFlag(): string {
  return process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';
}

export function sandboxExecArgv(scriptPath: string, memoryMb: number): string[] {
  const workspace = path.join(ROOT, 'workspace');
  const readable = [
    path.join(ROOT, 'package.json'),
    path.join(ROOT, 'runtime'),
    path.join(ROOT, 'servers'),
    path.join(ROOT, 'skills'),
    workspace,
    scriptPath,
  ];
  const stripFlags = process.execArgv.filter((a) => /strip-types|transform-types/.test(a));
  return [
    ...stripFlags,
    '--disable-warning=ExperimentalWarning',
    permissionFlag(),
    ...readable.map((p) => `--allow-fs-read=${p}`),
    `--allow-fs-write=${workspace}`,
    `--max-old-space-size=${memoryMb}`,
    '--import',
    pathToFileURL(path.join(ROOT, 'runtime', 'sandbox-preload.ts')).href,
  ];
}

export async function runSandboxed(scriptPath: string, config: CodeModeConfig, overrides: RunOverrides = {}): Promise<RunReport> {
  const limits = { ...config.sandbox, ...Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined)) };
  const absScript = path.resolve(scriptPath);
  const rel = path.relative(ROOT, absScript);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`script must live inside ${ROOT} (use workspace/ for scratch scripts) so #servers/#runtime imports resolve`);
  }

  mkdirSync(path.join(ROOT, 'workspace'), { recursive: true });
  const vault = new PrivacyVault(config.privacy, path.join(stateDir(), 'vault.json'));
  const host = new ToolHost(config, vault);
  const started = Date.now();
  let logs = '';
  let outcome: SandboxToHost | undefined;
  let killedFor: string | undefined;

  const child = fork(path.join(ROOT, 'runtime', 'sandbox-entry.ts'), [absScript], {
    cwd: path.join(ROOT, 'workspace'),
    execArgv: sandboxExecArgv(absScript, limits.memoryMb),
    env: { MCP_CODE_MODE_SANDBOX: '1', MCP_CODE_MODE_MAX_ROWS: String(limits.maxRows), NODE_NO_WARNINGS: '1', TZ: process.env.TZ ?? 'UTC' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    serialization: 'json',
  });

  const capture = (chunk: Buffer): void => {
    if (logs.length < limits.maxLogChars * 4) logs += chunk.toString('utf8');
  };
  child.stdout?.on('data', capture);
  child.stderr?.on('data', capture);

  const timer = setTimeout(() => {
    killedFor = `timeout: exceeded ${limits.timeoutMs}ms`;
    child.kill('SIGKILL');
  }, limits.timeoutMs);

  child.on('message', (raw: unknown) => {
    const msg = raw as SandboxToHost;
    if (msg.type === 'call') {
      host.call(msg.server, msg.tool, msg.input).then(
        (value) => reply({ type: 'callResult', id: msg.id, ok: true, value }),
        (err: Error) => reply({ type: 'callResult', id: msg.id, ok: false, error: err.message }),
      );
    } else {
      outcome = msg;
    }
  });

  function reply(msg: HostToSandbox): void {
    if (child.connected) child.send(msg);
  }

  const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.on('exit', (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(timer);
  await host.close();

  // Console output only ever contained tokenized data, but mask again defensively.
  const cleanLogs = clip(vault.tokenizeString(logs.trim()), limits.maxLogChars);
  const stats = { toolCalls: host.toolCalls, durationMs: 0, maskedValues: 0 };
  const finish = (report: RunReport): RunReport => {
    vault.save();
    stats.durationMs = Date.now() - started;
    stats.maskedValues = vault.tokenizedCount;
    return report;
  };

  if (outcome?.type === 'result') {
    // Tool results are already tokenized; this also covers data read straight from workspace/ files.
    let result: unknown = vault.tokenize(outcome.value ?? null);
    // Still too big for the model? Tighten strings and nesting, then hard-clip as a last resort.
    for (const maxString of [120, 40]) {
      if (JSON.stringify(result).length <= limits.maxOutputChars) break;
      result = summarizeForModel(result, { maxRows: limits.maxRows, maxString, maxDepth: 4 });
    }
    const json = JSON.stringify(result);
    if (json.length > limits.maxOutputChars) result = clip(json, limits.maxOutputChars);
    return finish({ ok: true, result, ...(cleanLogs ? { logs: cleanLogs } : {}), stats });
  }

  let error = outcome?.type === 'error' ? outcome.message : killedFor;
  if (!error) {
    error = /heap out of memory|Reached heap limit/i.test(logs)
      ? `memory limit: exceeded ${limits.memoryMb}MB heap`
      : `sandbox exited unexpectedly (code ${exit.code}, signal ${exit.signal})`;
  }
  const stack = outcome?.type === 'error' && outcome.stack ? `\n${outcome.stack}` : '';
  return finish({ ok: false, error: vault.tokenizeString(error + stack), ...(cleanLogs ? { logs: cleanLogs } : {}), stats });
}
