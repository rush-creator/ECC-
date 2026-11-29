/**
 * 02 · On-demand loading. Instead of putting every tool definition in context,
 * search the generated catalog and open only the wrapper files you need.
 *
 *   search_tools('send email', 'name')          -> where to look
 *   search_tools('send email', 'description')   -> what it does
 *   search_tools('send email', 'full')          -> full input/output schema + signature
 *
 * Saved skills (skills/<name>/SKILL.md) are searched too, so proven code is reused.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.ts';
import type { Catalog, CatalogEntry, JsonSchema } from './types.ts';

export type Detail = 'name' | 'description' | 'full';

export type ToolHit =
  | { kind: 'tool'; server: string; tool: string; file: string }
  | { kind: 'tool'; server: string; tool: string; file: string; fn: string; description: string }
  | { kind: 'tool'; server: string; tool: string; file: string; fn: string; description: string; signature: string; inputSchema: JsonSchema; outputSchema?: JsonSchema };

export type SkillHit = { kind: 'skill'; name: string; file: string; description?: string };

export type SearchResult = { total: number; results: Array<ToolHit | SkillHit> };

type SkillEntry = { name: string; file: string; description: string };

function loadCatalog(root: string): CatalogEntry[] {
  const file = path.join(root, 'servers', '_catalog.json');
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, 'utf8')) as Catalog).tools;
}

function loadSkills(root: string): SkillEntry[] {
  const dir = path.join(root, 'skills');
  if (!existsSync(dir)) return [];
  const out: SkillEntry[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const md = path.join(dir, entry.name, 'SKILL.md');
    if (!existsSync(md)) continue;
    const text = readFileSync(md, 'utf8');
    const description = /^description:\s*"?(.*?)"?\s*$/m.exec(text)?.[1] ?? '';
    out.push({ name: entry.name, file: `skills/${entry.name}/${entry.name}.ts`, description });
  }
  return out;
}

const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

function score(query: string, terms: string[], name: string, group: string, description: string): number {
  const n = name.toLowerCase();
  const nameWords = new Set(words(name));
  const descWords = new Set(words(description));
  const groupWords = new Set(words(group));
  let s = query && n.includes(query.toLowerCase().replace(/\s+/g, '_')) ? 5 : 0;
  for (const t of terms) {
    if (nameWords.has(t)) s += 3;
    else if (n.includes(t)) s += 2;
    if (groupWords.has(t)) s += 2;
    if (descWords.has(t)) s += 1;
  }
  return s;
}

export function search_tools(query: string, detail: Detail = 'description', opts: { limit?: number; root?: string } = {}): SearchResult {
  const root = opts.root ?? ROOT;
  const limit = opts.limit ?? 10;
  const terms = words(query);

  const scored: Array<{ s: number; hit: ToolHit | SkillHit }> = [];
  for (const t of loadCatalog(root)) {
    const s = terms.length ? score(query, terms, t.tool, t.server, t.description) : 1;
    if (s <= 0) continue;
    const base = { kind: 'tool' as const, server: t.server, tool: t.tool, file: t.file };
    const hit: ToolHit =
      detail === 'name'
        ? base
        : detail === 'description'
          ? { ...base, fn: t.fn, description: t.description.slice(0, 240) }
          : { ...base, fn: t.fn, description: t.description, signature: t.signature, inputSchema: t.inputSchema, outputSchema: t.outputSchema };
    scored.push({ s, hit });
  }
  for (const k of loadSkills(root)) {
    const s = terms.length ? score(query, terms, k.name, 'skill', k.description) + 1 : 1;
    if (s <= 1 && terms.length) continue;
    scored.push({ s, hit: detail === 'name' ? { kind: 'skill', name: k.name, file: k.file } : { kind: 'skill', ...k } });
  }

  scored.sort((a, b) => b.s - a.s);
  return { total: scored.length, results: scored.slice(0, limit).map((x) => x.hit) };
}

export const searchTools = search_tools;
