/**
 * Loads mcp.config.json: which MCP servers exist ({SERVIDORES_MCP}), which fields
 * are private ({CAMPOS_PRIVADOS}) and the sandbox limits.
 *
 * Server entries use the same shape as ../mcp-configs/mcp-servers.json, so entries
 * can be copied across or pulled in with "include".
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export type StdioServerConfig = {
  type?: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  description?: string;
};

export type HttpServerConfig = {
  type: 'http' | 'streamable-http';
  url: string;
  headers?: Record<string, string>;
  description?: string;
};

export type ServerConfig = StdioServerConfig | HttpServerConfig;

export type PrivacyFieldRule = {
  /** Built-in detector: "email" | "phone" | "credit_card". */
  pattern?: string;
  /** Custom regular expression (source). Matches anywhere in any string. */
  regex?: string;
  /** Object keys whose whole value is private (case-insensitive), e.g. ["email", "mail"]. */
  keys?: string[];
};

export type PrivacyConfig = {
  enabled: boolean;
  /** Token label -> rule. The label becomes the token prefix: EMAIL -> [EMAIL_1]. */
  fields: Record<string, PrivacyFieldRule>;
};

export type SandboxConfig = {
  timeoutMs: number;
  memoryMb: number;
  maxRows: number;
  maxOutputChars: number;
  maxLogChars: number;
  maxToolCalls: number;
  callTimeoutMs: number;
};

export type CodeModeConfig = {
  servers: Record<string, ServerConfig>;
  privacy: PrivacyConfig;
  sandbox: SandboxConfig;
  configPath: string;
};

type RawConfig = {
  servers?: Record<string, ServerConfig>;
  include?: Array<{ file: string; servers?: string[] }>;
  privacy?: Partial<PrivacyConfig>;
  sandbox?: Partial<SandboxConfig>;
};

export const DEFAULT_SANDBOX: SandboxConfig = {
  timeoutMs: 30_000,
  memoryMb: 256,
  maxRows: 5,
  maxOutputChars: 4_000,
  maxLogChars: 2_000,
  maxToolCalls: 500,
  callTimeoutMs: 60_000,
};

export const DEFAULT_PRIVACY: PrivacyConfig = {
  enabled: true,
  fields: {
    EMAIL: { pattern: 'email', keys: ['email', 'mail', 'emailAddress', 'email_address'] },
    PHONE: { pattern: 'phone', keys: ['phone', 'phoneNumber', 'phone_number', 'mobile', 'tel'] },
  },
};

export function stateDir(): string {
  return process.env.MCP_CODE_MODE_STATE_DIR || path.join(ROOT, '.state');
}

export function resolveConfigPath(explicit?: string): string {
  return path.resolve(explicit || process.env.MCP_CODE_MODE_CONFIG || path.join(ROOT, 'mcp.config.json'));
}

export function loadConfig(explicit?: string): CodeModeConfig {
  const configPath = resolveConfigPath(explicit);
  if (!existsSync(configPath)) {
    throw new Error(`Config not found: ${configPath}`);
  }
  const raw = JSON.parse(readFileSync(configPath, 'utf8')) as RawConfig;
  const baseDir = path.dirname(configPath);

  const servers: Record<string, ServerConfig> = {};
  for (const inc of raw.include ?? []) {
    const incPath = path.resolve(baseDir, inc.file);
    const incRaw = JSON.parse(readFileSync(incPath, 'utf8')) as { mcpServers?: Record<string, ServerConfig> };
    const pool = incRaw.mcpServers ?? {};
    for (const name of inc.servers ?? Object.keys(pool)) {
      if (!pool[name]) throw new Error(`include: server "${name}" not found in ${inc.file}`);
      servers[name] = pool[name];
    }
  }
  Object.assign(servers, raw.servers ?? {});

  return {
    servers,
    privacy: {
      enabled: raw.privacy?.enabled ?? DEFAULT_PRIVACY.enabled,
      fields: raw.privacy?.fields ?? DEFAULT_PRIVACY.fields,
    },
    sandbox: { ...DEFAULT_SANDBOX, ...(raw.sandbox ?? {}) },
    configPath,
  };
}

const PLACEHOLDER = /^YOUR_[A-Z0-9_]+_HERE$/;

/**
 * Expands ${VAR} and ${ROOT} in a config string. Template placeholders such as
 * "YOUR_GITHUB_PAT_HERE" (as used in mcp-configs/) resolve to process.env[fallbackKey].
 * Secrets therefore stay in the host environment and are never written to this config.
 */
export function expandValue(value: string, fallbackKey?: string): string {
  if (PLACEHOLDER.test(value) && fallbackKey) {
    const fromEnv = process.env[fallbackKey];
    if (!fromEnv) throw new Error(`environment variable ${fallbackKey} is not set`);
    return fromEnv;
  }
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, name: string) => {
    if (name === 'ROOT') return ROOT;
    const fromEnv = process.env[name];
    if (fromEnv === undefined) throw new Error(`environment variable ${name} is not set`);
    return fromEnv;
  });
}

export function isHttpServer(cfg: ServerConfig): cfg is HttpServerConfig {
  return 'url' in cfg && typeof cfg.url === 'string';
}
