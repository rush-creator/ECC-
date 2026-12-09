# Validated Ambition

A small operating loop for this repository, adapted from Addy Osmani's essay on
being 10-100x more ambitious with agents. The essay's core claim: once agents make
building cheap, the bottleneck moves to **verifying** the work, **deciding** what is
worth shipping, and **killing** what is not. The goal is not 10x output; it is 10x
*validated* output.

## The rule

Only raise ambition (bigger agent tasks, more parallel work, more skills) as fast as
the checks keep up. If the checks are red or the revert rate is climbing, step back a
level and build the missing checks first.

## 1. Checks first

The baseline check is the full suite:

```bash
node tests/run-all.js
```

A red main branch hides every other signal. Treat a failing suite on the default
branch as the first item of work, before new features.

Lessons from the first pass (2026-12):

- Two pull requests that were each green merged into a red main: a security change
  made Go/Python pre-push checks opt-in, while a parallel change added pytest tests
  that assumed they ran by default. Rerun the suite after merging, not only per PR.
- Tests must not inherit ambient environment that changes behavior. One hook test
  passed in a terminal but failed inside a non-CLI agent session because it inherited
  `CLAUDE_CODE_ENTRYPOINT`. Pin every variable the code under test branches on.
- A guard added for one install target (`plan.adapter.id`) crashed plans with no
  adapter. New guards should tolerate the shapes existing callers already pass.

## 2. Measure the signals

```bash
node scripts/ambition-signals.js                # last 90 days
node scripts/ambition-signals.js --since "180 days ago"
node scripts/ambition-signals.js --json         # for dashboards
```

| Signal | What it measures | Source |
|---|---|---|
| Revert rate | Output that had to be undone: the cheapest "slop meter" | git (`Revert "..."`, `revert:`) |
| Fix share | Effort spent reworking recent output | git (`fix:` / `fix(scope):`) |
| Revert-rate trend | Whether the newer half of the window is worse than the older half | git, weekly buckets |
| Time from evidence to decision | How long experiments wait for a keep/kill call | kill ledger below (manual) |
| Kill-on-time share | Share of missed-threshold experiments actually removed by their kill date | kill ledger below (manual) |

The revert rate undercounts when broken changes are left in place instead of
reverted, so read it together with the state of the test suite.

## 3. Divide the estimate by 30

Before planning a large piece of work, divide the estimate by 30 (three months
becomes three days) and ask "what would have to be true to finish by then?" Sort the
answers into three groups:

| Group | Meaning | Action |
|---|---|---|
| Real constraint | Review, other people, external systems | Start on it today |
| Assumed constraint | A process built for when building was slow | Try the work without it |
| Missing check | Nothing exists to prove the result is right | Build it first |

This is an experiment, not a commitment. Its value is finding out where the time
actually goes.

## 4. Experiments need a metric and a kill date

Cheap to build is not cheap to maintain: every skill, agent, or command added here
is one more thing to document, test, and keep working across harnesses. Before adding
something experimental, write its keep criterion and kill date, and default to
killing it.

Kill ledger (add a row per experiment):

| Item | Added | Keep if | Decide by | Outcome |
|---|---|---|---|---|
| `scripts/ambition-signals.js` | 2026-12-09 | Run at least monthly and used in at least one keep/kill decision | 2027-03-09 | pending |

## 5. Keep an impossible list

Record agent failures in [IMPOSSIBLE.md](../IMPOSSIBLE.md) with the prompt, the
context, and the failed check, and rerun the open entries when a new model ships.
