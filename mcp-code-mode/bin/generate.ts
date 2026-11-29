#!/usr/bin/env node
/**
 * Connects to every server in mcp.config.json ({SERVIDORES_MCP}), lists its tools
 * and writes one typed wrapper per tool:
 *
 *   servers/<server>/<tool>.ts     typed Input, typed Output, one callMCPTool() call
 *   servers/_catalog.json          index used by search_tools()
 *
 *   node bin/generate.ts                       # all servers
 *   node bin/generate.ts --server github       # only some (repeatable)
 *   node bin/generate.ts --config other.json --out /tmp/servers
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { GENERATED_HEADER, generateToolModule, safeFileName } from '../runtime/codegen.ts';
import { ROOT, loadConfig } from '../runtime/config.ts';
import { McpClient } from '../runtime/mcp-client.ts';
import type { Catalog, CatalogEntry } from '../runtime/types.ts';

const { values } = parseArgs({
  options: {
    server: { type: 'string', multiple: true },
    config: { type: 'string' },
    out: { type: 'string' },
  },
});

const config = loadConfig(values.config);
const outDir = path.resolve(values.out ?? path.join(ROOT, 'servers'));
const catalogFile = path.join(outDir, '_catalog.json');
const selected = values.server?.length ? values.server : Object.keys(config.servers);

for (const name of selected) {
  if (!config.servers[name]) {
    console.error(`unknown server "${name}". Configured: ${Object.keys(config.servers).join(', ')}`);
    process.exit(2);
  }
}

mkdirSync(outDir, { recursive: true });
const previous: CatalogEntry[] = existsSync(catalogFile) ? (JSON.parse(readFileSync(catalogFile, 'utf8')) as Catalog).tools : [];
const regenerated = new Set<string>();
const entries: CatalogEntry[] = [];
let failures = 0;

for (const server of selected) {
  const dirName = safeFileName(server);
  const dir = path.join(outDir, dirName);
  let client: McpClient | undefined;
  try {
    client = await McpClient.connect(server, config.servers[server]);
    const tools = await client.listTools();
    mkdirSync(dir, { recursive: true });

    const written = new Set<string>();
    for (const tool of tools) {
      const gen = generateToolModule(server, tool);
      if (written.has(gen.fileName)) throw new Error(`two tools map to ${gen.fileName}`);
      written.add(gen.fileName);
      writeFileSync(path.join(dir, gen.fileName), gen.source);
      entries.push({
        server,
        tool: tool.name,
        fn: gen.fn,
        file: `servers/${dirName}/${gen.fileName}`,
        description: (tool.description ?? tool.title ?? '').trim(),
        inputSchema: tool.inputSchema ?? { type: 'object', properties: {} },
        ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
        signature: gen.signature,
      });
    }
    // Remove wrappers for tools the server no longer exposes (generated files only).
    for (const f of readdirSync(dir)) {
      if (f.endsWith('.ts') && !written.has(f) && readFileSync(path.join(dir, f), 'utf8').startsWith(GENERATED_HEADER)) {
        rmSync(path.join(dir, f));
      }
    }
    regenerated.add(server);
    console.log(`✓ ${server}: ${tools.length} tool(s) -> ${path.relative(process.cwd(), dir) || dir}`);
  } catch (err) {
    failures++;
    console.error(`✗ ${server}: ${(err as Error).message.split('\n')[0]}`);
  } finally {
    await client?.close().catch(() => {});
  }
}

const merged = [...previous.filter((e) => !regenerated.has(e.server) && config.servers[e.server]), ...entries].sort(
  (a, b) => a.server.localeCompare(b.server) || a.tool.localeCompare(b.tool),
);
const catalog: Catalog = { generatedAt: new Date().toISOString(), tools: merged };
writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`);
console.log(`catalog: ${merged.length} tool(s) in ${path.relative(process.cwd(), catalogFile) || catalogFile}`);
process.exit(failures && !regenerated.size ? 1 : 0);
