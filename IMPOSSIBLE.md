# IMPOSSIBLE.md

Tasks an agent tried in this repository and could not finish, kept so they can be
retried when models or our checks improve. Many "impossible" tasks turn out to be
underspecified, so every entry records the input and the check, not only the outcome.

See [docs/VALIDATED-AMBITION.md](docs/VALIDATED-AMBITION.md) for how this list fits
the rest of the loop.

## How to use

1. When an agent fails a task, add an entry below. Do not delete old entries; mark them.
2. Record the exact prompt (or a link to it), the context the agent had, and the
   check that failed. "It didn't work" is not an entry.
3. When a new model ships, or when you add a better check, rerun the open entries.
4. Update the status: `open`, `solved (<model or date>)`, or `underspecified`
   (the task was vague; the rewritten task moves to a new entry).

## Entry template

```markdown
### <short task name>

- **Date / model:** 2026-12-09 / <model id>
- **Status:** open
- **Task:** what was asked, in one or two sentences
- **Prompt:** the prompt, or a link to the session or file holding it
- **Context given:** files, docs, tools and constraints the agent had
- **Check that failed:** the test, command, or acceptance criterion, and its output
- **Why we think it failed:** vague goal / missing check / model limit / unknown
- **Next attempt:** what to change in the input or the check before retrying
```

## Entries

No entries yet.
