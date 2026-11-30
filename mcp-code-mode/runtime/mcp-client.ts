/** MCP client used by the host (never by sandboxed code). */
import path from 'node:path';
import { ROOT, expandValue, isHttpServer, type ServerConfig } from './config.ts';
import { HttpTransport, StdioTransport, type Transport } from './transports.ts';
import type { JsonValue, ToolDescriptor } from './types.ts';

export const PROTOCOL_VERSION = '2025-06-18';

type CallToolResult = {
  content?: Array<Record<string, unknown>>;
  structuredContent?: JsonValue;
  isError?: boolean;
};

export class ToolError extends Error {}

function expandRecord(record: Record<string, string> | undefined, label: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(record ?? {})) {
    try {
      out[key] = expandValue(value, key);
    } catch (err) {
      throw new Error(`[${label}] ${(err as Error).message}`);
    }
  }
  return out;
}

export class McpClient {
  readonly name: string;
  private readonly transport: Transport;

  private constructor(name: string, transport: Transport) {
    this.name = name;
    this.transport = transport;
  }

  static async connect(name: string, cfg: ServerConfig, timeoutMs = 30_000): Promise<McpClient> {
    let transport: Transport;
    if (isHttpServer(cfg)) {
      transport = new HttpTransport(expandValue(cfg.url), expandRecord(cfg.headers, name), name);
    } else {
      const env = { ...process.env, ...expandRecord(cfg.env, name) };
      const args = (cfg.args ?? []).map((a) => expandValue(a));
      const cwd = cfg.cwd ? path.resolve(ROOT, expandValue(cfg.cwd)) : ROOT;
      transport = new StdioTransport({ command: expandValue(cfg.command), args, env, cwd }, name);
    }
    try {
      const init = (await transport.request(
        'initialize',
        {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'ecc-mcp-code-mode', version: '0.1.0' },
        },
        timeoutMs,
      )) as { protocolVersion?: string };
      transport.setProtocolVersion(init?.protocolVersion ?? PROTOCOL_VERSION);
      await transport.notify('notifications/initialized');
    } catch (err) {
      await transport.close().catch(() => {});
      throw err;
    }
    return new McpClient(name, transport);
  }

  async listTools(timeoutMs = 30_000): Promise<ToolDescriptor[]> {
    const tools: ToolDescriptor[] = [];
    let cursor: string | undefined;
    do {
      const page = (await this.transport.request('tools/list', cursor ? { cursor } : {}, timeoutMs)) as {
        tools?: ToolDescriptor[];
        nextCursor?: string;
      };
      tools.push(...(page.tools ?? []));
      cursor = page.nextCursor;
    } while (cursor);
    return tools;
  }

  async callTool(tool: string, args: unknown, timeoutMs: number): Promise<JsonValue> {
    const raw = (await this.transport.request('tools/call', { name: tool, arguments: args ?? {} }, timeoutMs)) as CallToolResult;
    return normalizeToolResult(raw, `${this.name}.${tool}`);
  }

  close(): Promise<void> {
    return this.transport.close();
  }
}

function parseMaybeJson(text: string): JsonValue {
  const trimmed = text.trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.parse(trimmed) as JsonValue;
    } catch {
      /* fall through */
    }
  }
  return text;
}

/**
 * Turns an MCP CallToolResult into plain JSON for code: structuredContent wins,
 * otherwise text blocks are parsed as JSON when possible. Binary payloads are
 * replaced by a short descriptor so they never flood the sandbox or the model.
 */
export function normalizeToolResult(raw: CallToolResult, label: string): JsonValue {
  const blocks = (raw?.content ?? []).map((block): JsonValue => {
    if (block.type === 'text') return parseMaybeJson(String(block.text ?? ''));
    if (block.type === 'resource') {
      const res = (block.resource ?? {}) as Record<string, unknown>;
      return { type: 'resource', uri: String(res.uri ?? ''), text: typeof res.text === 'string' ? res.text : null };
    }
    const data = typeof block.data === 'string' ? block.data : '';
    return { type: String(block.type ?? 'unknown'), mimeType: String(block.mimeType ?? ''), bytes: Math.floor((data.length * 3) / 4) };
  });

  if (raw?.isError) {
    const message = blocks.map((b) => (typeof b === 'string' ? b : JSON.stringify(b))).join('\n') || 'tool returned an error';
    throw new ToolError(`${label} failed: ${message}`);
  }
  if (raw?.structuredContent !== undefined) return raw.structuredContent;
  if (blocks.length === 0) return null;
  return blocks.length === 1 ? blocks[0] : blocks;
}
