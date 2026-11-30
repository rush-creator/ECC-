---
name: code-mode
description: Run a task against MCP tools in code mode - typed per-tool wrappers, on-demand discovery, sandboxed execution, filtered output, PII tokens and reusable skills.
argument-hint: "<task> [servers: a,b] [private: email,phone]"
allowed-tools: ["Bash", "Read", "Write", "Edit", "Grep", "Glob"]
---

# /code-mode

Code mode for MCP. Do the task below by writing and running code in
`mcp-code-mode/`, not by calling MCP tools one at a time.

## Inputs

- **{TAREA}** (task): $ARGUMENTS
- **{SERVIDORES_MCP}** (servers): the `servers:` list in the arguments if given;
  otherwise every server in `mcp-code-mode/mcp.config.json`.
- **{CAMPOS_PRIVADOS}** (private fields): the `private:` list in the arguments if
  given; otherwise `privacy.fields` in `mcp-code-mode/mcp.config.json`.

If a requested server or private field is missing from `mcp.config.json`, add it
there first (secrets only as `${ENV_VAR}` references, never literal values).

All commands below run from `mcp-code-mode/`.

## 01 Tools as files

- Every tool of {SERVIDORES_MCP} must exist as `servers/<server>/<tool>.ts` with
  a typed input, a typed output and exactly one `callMCPTool()` call.
- If a server's folder is missing or stale, run
  `node bin/generate.ts --server <name>`. Never hand-edit generated files.

## 02 Load on demand

- Never read all tool definitions at once.
- `ls servers/` and open only the files the task needs.
- Find tools with `node bin/search-tools.ts "<need>" --detail name`, then
  `--detail description`, and `--detail full` only for the tools you will call.
  Inside scripts use `search_tools(query, detail)` from `#runtime/search-tools.ts`.
- Check `skills/` first: reuse a saved skill when one fits.

## 03 Filter in code

- Filter, combine and count inside the sandbox with `#runtime/filter.ts`
  (`summarize`, `countBy`, `groupBy`, `topN`, `joinBy`).
- Return only a count plus at most 5 relevant rows. Never return a full,
  unfiltered dataset.

## 04 Loops in code

- Polling, retries and conditions run in code with `#runtime/loops.ts`
  (`poll`, `retry`, `paginate`, `mapLimit`, `sleep`).
- Do not bring each tool call or each wait back through the model.

## 05 Private by default

- {CAMPOS_PRIVADOS} reach the script only as tokens such as `[EMAIL_1]` and
  `[PHONE_1]`. Pass tokens straight to other tools; the host restores the real
  values. Never try to recover, print or guess the real values.

## 06 Reusable skills

- When a script works, save it:
  `node bin/save-skill.ts <script.ts> --name <kebab-case> --description "<one line>"`.
  This writes `skills/<name>/<name>.ts` and `skills/<name>/SKILL.md`.
- Write skills as exported functions so later tasks can import them from
  `#skills/<name>/<name>.ts`.

## Execution

1. Write the script in `workspace/<task-name>.ts`. Its default export (a value
   or an async function) is the result. Import with `#servers/...`,
   `#runtime/...` and `#skills/...`.
2. Run it in the sandbox: `node bin/run.ts workspace/<task-name>.ts`. The
   sandbox has a time limit, a memory limit, no network and no environment
   secrets. Use `--timeout <ms>` or `--memory <mb>` only when the task needs it.
3. If it fails, fix the script and run it again. Do not fall back to direct MCP
   tool calls.
4. Report the result summary (count plus at most 5 rows, tokens only), the tool
   call count from `stats`, and whether you saved a skill.
