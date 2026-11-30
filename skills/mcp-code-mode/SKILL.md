---
name: mcp-code-mode
description: "Use MCP tools through code instead of direct tool calls: typed per-tool wrappers in mcp-code-mode/servers, on-demand discovery with search_tools, sandboxed execution that returns only counts plus at most 5 rows, PII tokenization, and reusable code skills."
metadata:
  origin: ECC
---

# MCP Code Mode

Work with MCP servers by writing a short TypeScript script and running it in the
`mcp-code-mode/` sandbox. Tool definitions stay out of context until needed,
large results are filtered in code, and private values reach the model only as
tokens such as `[EMAIL_1]`.

## When to Use

- A task touches many MCP tools, or tools that return large datasets
- Results need filtering, joining, counting or pagination before they are useful
- Work involves polling, retries or waiting on asynchronous jobs
- Tool data contains personal data (emails, phones, card numbers) the model should not see
- The same multi-tool workflow will be needed again

## How It Works

All commands run from `mcp-code-mode/` (ships in the ECC repository; copy that
directory into the project if it is missing).

1. **Tools as files.** `node bin/generate.ts` writes `servers/<server>/<tool>.ts`
   for every server in `mcp.config.json`. Each file has a typed input, a typed
   output and one `callMCPTool()` call.
2. **Load on demand.** Never read every definition. Run `ls servers/` and then
   `node bin/search-tools.ts "<need>" --detail name|description|full`. Open only
   the wrapper files the task needs. Check `skills/` first for proven code.
3. **Filter in code.** Use `#runtime/filter.ts` (`summarize`, `countBy`,
   `groupBy`, `topN`, `joinBy`). Return a count plus at most 5 relevant rows.
   The runner also caps any returned array to 5 rows.
4. **Loop in code.** Use `#runtime/loops.ts` (`retry`, `poll`, `paginate`,
   `mapLimit`) so waits and retries do not round-trip through the model.
5. **Privacy by default.** Results arrive with private fields replaced by
   tokens. Pass tokens straight into other tools: the host swaps the real
   values back in. Do not try to recover real values.
6. **Save what works.** Run
   `node bin/save-skill.ts <script.ts> --name <kebab> --description "<one line>"`
   to write `skills/<name>/<name>.ts` and `skills/<name>/SKILL.md`.

Scripts run with `node bin/run.ts <file.ts>` or `--code "<ts>"`. The sandbox
has a timeout, a heap cap, no network, no child processes, an empty
environment, and writes only to `workspace/`.

## Examples

Find tools, then run a filtered query:

```bash
cd mcp-code-mode
node bin/search-tools.ts "contacts" --detail description
node bin/run.ts --code "import { listContacts } from '#servers/demo-crm/list_contacts.ts';
import { summarize } from '#runtime/filter.ts';
export default async () => summarize((await listContacts({ limit: 200 })).contacts,
  { where: (c) => c.stage === 'proposal' && c.lastContactDays > 30 });"
```

Poll an export job without model round-trips:

```ts
import { startExport } from '#servers/demo-crm/start_export.ts';
import { getExportStatus } from '#servers/demo-crm/get_export_status.ts';
import { poll } from '#runtime/loops.ts';

export default async function main() {
  const { jobId } = await startExport();
  return poll(() => getExportStatus({ jobId }), { until: (s) => s.state === 'done' });
}
```

Add a server from the shared catalog, then regenerate it:

```json
"include": [{ "file": "../mcp-configs/mcp-servers.json", "servers": ["github"] }]
```

```bash
node bin/generate.ts --server github
```

See `mcp-code-mode/README.md` for configuration, privacy rules and sandbox details.
