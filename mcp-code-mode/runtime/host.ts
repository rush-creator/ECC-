/**
 * The host side of a sandboxed run. It owns the MCP connections and the privacy
 * vault; sandboxed code reaches tools only through IPC messages handled here.
 */
import { McpClient } from './mcp-client.ts';
import type { CodeModeConfig } from './config.ts';
import type { PrivacyVault } from './privacy.ts';
import type { JsonValue } from './types.ts';

export class ToolHost {
  private readonly config: CodeModeConfig;
  private readonly vault: PrivacyVault;
  private readonly clients = new Map<string, Promise<McpClient>>();
  toolCalls = 0;

  constructor(config: CodeModeConfig, vault: PrivacyVault) {
    this.config = config;
    this.vault = vault;
  }

  async call(server: string, tool: string, input: unknown): Promise<JsonValue> {
    this.toolCalls++;
    if (this.toolCalls > this.config.sandbox.maxToolCalls) {
      throw new Error(`tool-call budget exceeded (${this.config.sandbox.maxToolCalls}); raise sandbox.maxToolCalls if intended`);
    }
    try {
      const client = await this.client(server);
      const realInput = this.vault.detokenize(input ?? {});
      const result = await client.callTool(tool, realInput, this.config.sandbox.callTimeoutMs);
      return this.vault.tokenize(result);
    } catch (err) {
      // Error text can echo private input back; mask it like any other output.
      throw new Error(this.vault.tokenizeString((err as Error).message));
    }
  }

  private client(server: string): Promise<McpClient> {
    let pending = this.clients.get(server);
    if (!pending) {
      const cfg = this.config.servers[server];
      if (!cfg) {
        return Promise.reject(new Error(`unknown MCP server "${server}" (configured: ${Object.keys(this.config.servers).join(', ') || 'none'})`));
      }
      pending = McpClient.connect(server, cfg);
      pending.catch(() => this.clients.delete(server));
      this.clients.set(server, pending);
    }
    return pending;
  }

  async close(): Promise<void> {
    const all = [...this.clients.values()];
    this.clients.clear();
    await Promise.allSettled(all.map(async (p) => (await p).close()));
  }
}
