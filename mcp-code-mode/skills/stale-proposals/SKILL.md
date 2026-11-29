---
name: stale-proposals
description: "Find CRM proposals untouched for N days; return per-company counts and the 5 oldest"
---

# stale-proposals

Find CRM proposals untouched for N days; return per-company counts and the 5 oldest

## When to Use

- A task needs: find CRM proposals untouched for N days; return per-company counts and the 5 oldest
- Prefer importing this skill over re-deriving the same tool calls.

## How It Works

- Entry file: `skills/stale-proposals/stale-proposals.ts`
- Exports: `staleProposals`, `main`
- MCP tools used: `demo-crm/list_contacts`
- Helpers used: `filter`, `loops`
- Runs only inside the sandbox (`node bin/run.ts`); private values arrive as tokens such as `[EMAIL_1]`.

## Examples

Run it directly:

```bash
node bin/run.ts skills/stale-proposals/stale-proposals.ts
```

Reuse it from another script:

```ts
import skill from '#skills/stale-proposals/stale-proposals.ts';

export default async function main() {
  return skill();
}
```
