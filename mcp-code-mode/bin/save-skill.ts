#!/usr/bin/env node
/**
 * 06 · Reusable skills. Save a script that worked as skills/<name>/<name>.ts plus a
 * SKILL.md describing it, so later tasks import it instead of rewriting it.
 *
 *   node bin/save-skill.ts workspace/my-task.ts --name stale-proposals \
 *     --description "Find proposals with no contact in N days, return count + top 5"
 *
 * Options: --force (overwrite an existing skill)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT } from '../runtime/config.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' },
    description: { type: 'string' },
    force: { type: 'boolean', default: false },
  },
});

const source = positionals[0];
const name = values.name ?? '';
const description = (values.description ?? '').replace(/\s+/g, ' ').trim();

if (!source || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || !description) {
  console.error('usage: node bin/save-skill.ts <script.ts> --name <kebab-case> --description "<one line>" [--force]');
  process.exit(2);
}

const code = readFileSync(path.resolve(source), 'utf8');
const dir = path.join(ROOT, 'skills', name);
const tsFile = path.join(dir, `${name}.ts`);
if (existsSync(tsFile) && !values.force) {
  console.error(`skills/${name} already exists; pass --force to overwrite`);
  process.exit(1);
}

const tools = [...new Set([...code.matchAll(/['"]#servers\/([^'"]+)\.ts['"]/g)].map((m) => m[1]))];
const helpers = [...new Set([...code.matchAll(/['"]#(?:runtime|skills)\/([^'"]+)\.ts['"]/g)].map((m) => m[1]))];
const exportsList = [...code.matchAll(/export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z0-9_$]*)/g)].map((m) => m[1] || 'default');

const md = `---
name: ${name}
description: ${JSON.stringify(description)}
---

# ${name}

${description}

## When to Use

- A task needs: ${description.charAt(0).toLowerCase()}${description.slice(1)}
- Prefer importing this skill over re-deriving the same tool calls.

## How It Works

- Entry file: \`skills/${name}/${name}.ts\`
- Exports: ${exportsList.length ? exportsList.map((e) => `\`${e}\``).join(', ') : '(none detected)'}
- MCP tools used: ${tools.length ? tools.map((t) => `\`${t}\``).join(', ') : '(none)'}
- Helpers used: ${helpers.length ? helpers.map((t) => `\`${t}\``).join(', ') : '(none)'}
- Runs only inside the sandbox (\`node bin/run.ts\`); private values arrive as tokens such as \`[EMAIL_1]\`.

## Examples

Run it directly:

\`\`\`bash
node bin/run.ts skills/${name}/${name}.ts
\`\`\`

Reuse it from another script:

\`\`\`ts
import skill from '#skills/${name}/${name}.ts';

export default async function main() {
  return skill();
}
\`\`\`
`;

mkdirSync(dir, { recursive: true });
writeFileSync(tsFile, code);
writeFileSync(path.join(dir, 'SKILL.md'), md);
console.log(`saved skills/${name}/${name}.ts and skills/${name}/SKILL.md`);
