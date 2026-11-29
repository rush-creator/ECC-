/**
 * Minimal MCP transports (JSON-RPC 2.0): stdio (newline-delimited) and Streamable HTTP.
 * Zero dependencies so the host stays small and auditable.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface Transport {
  request(method: string, params: unknown, timeoutMs: number): Promise<unknown>;
  notify(method: string, params?: unknown): Promise<void>;
  setProtocolVersion(version: string): void;
  close(): Promise<void>;
}

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
};

function rpcError(label: string, error: NonNullable<JsonRpcMessage['error']>): Error {
  return new Error(`[${label}] JSON-RPC error ${error.code}: ${error.message}`);
}

export type StdioSpec = {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd?: string;
};

export class StdioTransport implements Transport {
  private readonly label: string;
  private readonly proc: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, Pending>();
  private buffer = '';
  private nextId = 1;
  private stderrTail = '';
  private exited = false;

  constructor(spec: StdioSpec, label: string) {
    this.label = label;
    this.proc = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      windowsHide: true,
    });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk: string) => this.onData(chunk));
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });
    this.proc.stdin.on('error', () => { /* reported through 'exit' */ });
    this.proc.on('error', (err) => this.failAll(new Error(`[${label}] failed to start: ${err.message}`)));
    this.proc.on('exit', (code, signal) => {
      this.exited = true;
      const tail = this.stderrTail.trim() ? `\n--- server stderr (tail) ---\n${this.stderrTail.trim()}` : '';
      this.failAll(new Error(`[${label}] server exited (code ${code}, signal ${signal})${tail}`));
    });
  }

  setProtocolVersion(_version: string): void { /* not needed for stdio */ }

  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    if (this.exited) return Promise.reject(new Error(`[${this.label}] server is not running`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`[${this.label}] ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  async notify(method: string, params?: unknown): Promise<void> {
    this.write({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) });
  }

  async close(): Promise<void> {
    if (this.exited) return;
    this.proc.stdin.end();
    const done = new Promise<void>((resolve) => this.proc.once('exit', () => resolve()));
    const timer = setTimeout(() => this.proc.kill('SIGKILL'), 2000);
    this.proc.kill('SIGTERM');
    await done;
    clearTimeout(timer);
  }

  private write(msg: JsonRpcMessage): void {
    if (!this.exited) this.proc.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg: JsonRpcMessage;
      try {
        msg = JSON.parse(line) as JsonRpcMessage;
      } catch {
        continue; // servers sometimes log non-JSON to stdout; ignore it
      }
      this.onMessage(msg);
    }
  }

  private onMessage(msg: JsonRpcMessage): void {
    if (msg.method && msg.id !== undefined && msg.id !== null) {
      // Server -> client request. We support ping; everything else is "not found".
      if (msg.method === 'ping') this.write({ jsonrpc: '2.0', id: msg.id, result: {} });
      else this.write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
      return;
    }
    if (msg.method) return; // notification
    const pending = typeof msg.id === 'number' ? this.pending.get(msg.id) : undefined;
    if (!pending || typeof msg.id !== 'number') return;
    this.pending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.error) pending.reject(rpcError(this.label, msg.error));
    else pending.resolve(msg.result);
  }

  private failAll(err: Error): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
      this.pending.delete(id);
    }
  }
}

export class HttpTransport implements Transport {
  private readonly label: string;
  private readonly url: string;
  private readonly headers: Record<string, string>;
  private sessionId: string | undefined;
  private protocolVersion: string | undefined;
  private nextId = 1;

  constructor(url: string, headers: Record<string, string>, label: string) {
    this.url = url;
    this.headers = headers;
    this.label = label;
  }

  setProtocolVersion(version: string): void {
    this.protocolVersion = version;
  }

  async request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = this.nextId++;
    const res = await this.post({ jsonrpc: '2.0', id, method, params }, timeoutMs);
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new Error(`[${this.label}] HTTP ${res.status} for ${method}: ${body}`);
    }
    const contentType = res.headers.get('content-type') ?? '';
    const messages = contentType.includes('text/event-stream')
      ? await this.readSse(res, id)
      : ([] as JsonRpcMessage[]).concat((await res.json()) as JsonRpcMessage | JsonRpcMessage[]);
    const match = messages.find((m) => m.id === id);
    if (!match) throw new Error(`[${this.label}] no response for ${method}`);
    if (match.error) throw rpcError(this.label, match.error);
    return match.result;
  }

  async notify(method: string, params?: unknown): Promise<void> {
    const res = await this.post({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }, 10_000);
    await res.body?.cancel();
  }

  async close(): Promise<void> {
    if (!this.sessionId) return;
    try {
      await fetch(this.url, { method: 'DELETE', headers: this.baseHeaders(), signal: AbortSignal.timeout(5000) });
    } catch {
      /* best effort */
    }
  }

  private baseHeaders(): Record<string, string> {
    return {
      ...this.headers,
      ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
      ...(this.protocolVersion ? { 'mcp-protocol-version': this.protocolVersion } : {}),
    };
  }

  private async post(body: JsonRpcMessage, timeoutMs: number): Promise<Response> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        ...this.baseHeaders(),
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
    return res;
  }

  private async readSse(res: Response, id: number): Promise<JsonRpcMessage[]> {
    if (!res.body) return [];
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const out: JsonRpcMessage[] = [];
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep: number;
      while ((sep = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const event = buffer.slice(0, sep);
        buffer = buffer.slice(sep).replace(/^\r?\n\r?\n/, '');
        const data = event
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        try {
          const msg = JSON.parse(data) as JsonRpcMessage;
          out.push(msg);
          if (msg.id === id) {
            await reader.cancel();
            return out;
          }
        } catch {
          /* ignore malformed event */
        }
      }
    }
    return out;
  }
}
