/** Shared types for the MCP code-mode runtime. */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

/** Loose JSON Schema shape, as MCP servers publish it in tools/list. */
export type JsonSchema = {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema | JsonSchema[];
  prefixItems?: JsonSchema[];
  additionalProperties?: boolean | JsonSchema;
  enum?: JsonValue[];
  const?: JsonValue;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  $ref?: string;
  default?: JsonValue;
  [key: string]: unknown;
};

export type ToolDescriptor = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: Record<string, unknown>;
};

/** One row of servers/_catalog.json, written by bin/generate.ts and read by search_tools(). */
export type CatalogEntry = {
  server: string;
  tool: string;
  fn: string;
  file: string;
  description: string;
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  signature: string;
};

export type Catalog = {
  generatedAt: string;
  tools: CatalogEntry[];
};

/** Messages exchanged between the sandbox (child) and the host (parent) over IPC. */
export type SandboxToHost =
  | { type: 'call'; id: number; server: string; tool: string; input: unknown }
  | { type: 'result'; value: unknown }
  | { type: 'error'; message: string; stack?: string };

export type HostToSandbox =
  | { type: 'callResult'; id: number; ok: true; value: JsonValue }
  | { type: 'callResult'; id: number; ok: false; error: string };
