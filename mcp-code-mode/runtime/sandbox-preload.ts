/**
 * Loaded with --import before any user code in the sandbox. The Node permission
 * model (--permission) already denies child processes, workers, native addons and
 * file writes outside workspace/. This preload also removes network access: the
 * sandbox reaches the outside world only through callMCPTool() -> host.
 */
import { registerHooks } from 'node:module';

const BLOCKED = new Set([
  'child_process', 'cluster', 'dgram', 'dns', 'dns/promises', 'http', 'http2', 'https',
  'inspector', 'inspector/promises', 'net', 'tls', 'worker_threads', 'repl',
]);

registerHooks({
  resolve(specifier, context, nextResolve) {
    const bare = specifier.startsWith('node:') ? specifier.slice(5) : specifier;
    if (BLOCKED.has(bare)) {
      throw new Error(`[sandbox] module "${specifier}" is blocked. Reach external systems through callMCPTool().`);
    }
    return nextResolve(specifier, context);
  },
});

for (const name of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest'] as const) {
  try {
    Object.defineProperty(globalThis, name, {
      configurable: false,
      get() {
        throw new Error(`[sandbox] ${name} is disabled. Reach external systems through callMCPTool().`);
      },
    });
  } catch {
    /* property not present on this Node version */
  }
}
