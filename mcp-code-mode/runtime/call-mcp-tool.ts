/**
 * The single entry point every generated wrapper uses. Inside the sandbox it sends
 * the call to the host over IPC; the host talks to the MCP server, applies the
 * privacy vault, and sends back the (tokenized) result.
 */
import type { HostToSandbox, JsonValue } from './types.ts';

type Waiter = { resolve: (v: JsonValue) => void; reject: (e: Error) => void };

const waiters = new Map<number, Waiter>();
let seq = 0;
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  process.on('message', (raw: unknown) => {
    const msg = raw as HostToSandbox;
    if (!msg || msg.type !== 'callResult') return;
    const waiter = waiters.get(msg.id);
    if (!waiter) return;
    waiters.delete(msg.id);
    if (msg.ok) waiter.resolve(msg.value);
    else waiter.reject(new Error(msg.error));
  });
}

export function callMCPTool<T = JsonValue>(server: string, tool: string, input: unknown = {}): Promise<T> {
  if (typeof process.send !== 'function') {
    return Promise.reject(
      new Error('callMCPTool() only runs inside the sandbox. Execute the script with: node bin/run.ts <script.ts>'),
    );
  }
  listen();
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    waiters.set(id, { resolve: resolve as (v: JsonValue) => void, reject });
    process.send!({ type: 'call', id, server, tool, input });
  });
}
