# MCP Code Mode

Agents write and run code against MCP tools instead of calling tools one by one
through the model. Tool definitions load on demand, data is filtered before it
reaches the model, loops run as code, private values are swapped for tokens, and
working code is saved as reusable skills.

Requires Node.js >= 22.18 (native TypeScript type stripping and the permission
model). No runtime dependencies.

## Template mapping

| Template placeholder | Where it lives |
|---|---|
| `{SERVIDORES_MCP}` | `servers` (and `include`) in [`mcp.config.json`](mcp.config.json) |
| `{TAREA}` | The script you run with `node bin/run.ts` |
| `{CAMPOS_PRIVADOS}` | `privacy.fields` in [`mcp.config.json`](mcp.config.json) |

| Section | Implementation |
|---|---|
| 01 Tools as files | `bin/generate.ts` writes `servers/<server>/<tool>.ts` with a typed input, a typed output and one `callMCPTool()` call |
| 02 On-demand loading | `ls servers/`, open only the files you need; `search_tools(query, detail)` in `runtime/search-tools.ts` (CLI: `bin/search-tools.ts`) |
| 03 Filtering in code | `runtime/filter.ts` (`summarize`, `countBy`, `groupBy`, `topN`, `joinBy`); the runner always returns a count plus at most 5 rows |
| 04 Loops in code | `runtime/loops.ts` (`retry`, `poll`, `paginate`, `mapLimit`, `sleep`) |
| 05 Privacy by default | `runtime/privacy.ts`: the host tokenizes results (`[EMAIL_1]`, `[PHONE_1]`) and detokenizes arguments |
| 06 Reusable skills | `bin/save-skill.ts` writes `skills/<name>/<name>.ts` and `skills/<name>/SKILL.md` |
| Sandbox limits | `runtime/sandbox.ts`: separate process, Node permission model, no network, empty env, timeout and heap cap |

## Quick start

```bash
cd mcp-code-mode

# 1. Generate wrappers for every server in mcp.config.json
node bin/generate.ts

# 2. Discover tools without loading every definition
ls servers/
node bin/search-tools.ts "send email" --detail description
node bin/search-tools.ts "list_contacts" --detail full --limit 1

# 3. Run a script in the sandbox
node bin/run.ts workspace/examples/filter-contacts.ts
node bin/run.ts --code "import { listContacts } from '#servers/demo-crm/list_contacts.ts';
export default async () => (await listContacts({ stage: 'won' })).contacts;"

# 4. Save code that worked
node bin/save-skill.ts workspace/my-task.ts --name my-task --description "One line on what it does"
```

## Writing a script

A script is an ES module inside `mcp-code-mode/` (scratch work goes in
`workspace/`). Its default export, a value or an async function, is the result.

```ts
import { listContacts } from '#servers/demo-crm/list_contacts.ts';
import { paginate } from '#runtime/loops.ts';
import { countBy, summarize } from '#runtime/filter.ts';

export default async function main() {
  const all = await paginate((cursor) => listContacts({ cursor }), (p) => p.contacts);
  return {
    byStage: countBy(all, (c) => c.stage),
    stale: summarize(all, { where: (c) => c.lastContactDays > 60 }),
  };
}
```

Imports use the package aliases `#servers/*`, `#runtime/*` and `#skills/*`.

The runner prints one JSON report:

```json
{ "ok": true, "result": { "count": 120, "rows": ["...at most 5..."], "omitted": 115 },
  "logs": "...", "stats": { "toolCalls": 3, "durationMs": 150, "maskedValues": 240 } }
```

## Adding servers

Add entries to `servers` in `mcp.config.json`, using the same shape as
`../mcp-configs/mcp-servers.json`, or pull entries from that file:

```json
"include": [{ "file": "../mcp-configs/mcp-servers.json", "servers": ["github", "context7"] }]
```

Secrets stay in the host environment. `${VAR}` expands from `process.env`, and
template placeholders such as `YOUR_GITHUB_PAT_HERE` resolve from the env var
named by their key (`GITHUB_PERSONAL_ACCESS_TOKEN`). Then re-run
`node bin/generate.ts --server github`. HTTP servers use
`{ "type": "http", "url": "...", "headers": { ... } }`.

## Privacy

`privacy.fields` maps a token label to a detector:

```json
"EMAIL": { "pattern": "email", "keys": ["email", "mail"] },
"PHONE": { "pattern": "phone", "keys": ["phone", "mobile"] },
"CARD":  { "pattern": "credit_card" },
"SSN":   { "regex": "\\b\\d{3}-\\d{2}-\\d{4}\\b" },
"NAME":  { "keys": ["fullName", "contactName"] }
```

- `pattern` is a built-in detector (`email`, `phone`, `credit_card`), `regex` is
  a custom pattern, and `keys` masks the whole value of matching object keys.
- The host, not the sandbox, holds the vault. Tool results are tokenized before
  the sandbox sees them. Tokens in tool arguments are swapped back to real values
  only on the way to the MCP server.
- The final result, logs and error messages are masked again, which covers data
  read directly from `workspace/` files.
- Tokens are stable across runs. The vault is stored in `.state/vault.json` with
  mode 0600. It is git-ignored and outside the sandbox's readable paths.

## Sandbox

Each run is a separate Node process with:

- `--permission`: reads are limited to `runtime/`, `servers/`, `skills/`,
  `workspace/` and the script; writes only to `workspace/`. Child processes,
  worker threads and native addons are denied.
- No network: `net`, `http`, `https`, `tls`, `dns`, `child_process` and similar
  modules are blocked, and `fetch` and `WebSocket` are removed. External systems
  are reachable only through `callMCPTool()`.
- An empty environment, so API keys never reach the script.
- A wall-clock timeout (SIGKILL), a V8 heap cap, a tool-call budget, and an
  output cap (`sandbox.*` in the config; per run: `--timeout`, `--memory`,
  `--max-rows`).

The network block is enforced in-process (module resolution hooks). It covers
ordinary code but is not a security boundary against deliberately hostile code.
For untrusted code, also run the whole tool inside a container or VM without
network access.

## Development

```bash
npm install          # dev types only (typescript, @types/node)
npm run typecheck
node ../tests/mcp-code-mode/code-mode.test.js
```

`fixtures/demo-crm-server.ts` is an offline MCP server with synthetic data
(example.com addresses, 555 numbers) used by the examples and tests.
