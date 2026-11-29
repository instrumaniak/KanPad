# Testing strategies — from examples to invariant-driven robustness

This directory is the home for KanPad's research, catalog and playbooks for
**generated-input / invariant-driven testing** — the family of techniques we
want to apply across the codebase.

The motivating result: after the T054 ghost-card bug was reported from a user
screenshot, `frontend/e2e/dnd-monte-carlo.spec.ts` was added as a **regression
guard**. It performs 20 seeded random drags over 10 columns × 50 cards and
asserts invariants after every step (card count, unique ids, source/target
placement, no ghosts, API/DOM agreement). T054 records that it exercises same-
and cross-column drags and skips iterations where the sensor did not engage.
The usability improvements in T054 came from the dnd-kit upgrade and its review,
not from the randomized test.

## Documents

| Document | Purpose |
|---|---|
| [`00-analysis-summary.md`](./00-analysis-summary.md) | **Generated.** Inventory, labels, recommendation counts, P0 list, ranked first wave. |
| [`01-strategy-catalog.md`](./01-strategy-catalog.md) | Taxonomy of strategies, when to use which, tools and cost. |
| [`02-invariant-catalog.md`](./02-invariant-catalog.md) | Concrete invariants per KanPad domain, derived from the analysis. |
| [`03-randomized-e2e-playbook.md`](./03-randomized-e2e-playbook.md) | How to write seeded Monte Carlo / randomized interaction E2E tests. |
| [`04-fault-injection-playbook.md`](./04-fault-injection-playbook.md) | Network, runtime, DB and transaction fault injection with deterministic schedules. |
| [`05-mutation-and-fuzzing.md`](./05-mutation-and-fuzzing.md) | Grading the suite with mutation testing; fuzzing input boundaries; soak tests. |
| [`scripts/`](./scripts/) | Reproducible DB generation, querying and validation. |

## Reproducing the analysis

The SQLite DB is **disposable and never committed**. Everything durable lives in
`scripts/analysis-inputs.json` (manual labels, recommendation rules and their
invariant strings) and in the scripts. `02-invariant-catalog.md` is separately
hand-maintained. Regenerate from the repo root:

```sh
python3 specs/testing-strategies/scripts/build-analysis-db.py \
  --repo . --out /tmp/opencode/kanpad-testing-analysis/analysis.sqlite
python3 specs/testing-strategies/scripts/query-analysis.py \
  --db /tmp/opencode/kanpad-testing-analysis/analysis.sqlite \
  --out specs/testing-strategies/00-analysis-summary.md
python3 specs/testing-strategies/scripts/check-analysis.py \
  --repo . --db /tmp/opencode/kanpad-testing-analysis/analysis.sqlite \
  --summary specs/testing-strategies/00-analysis-summary.md
```

`check-analysis.py` must print `PASS`. It verifies inventory parity, label and
enum validity, recommendation coverage, that no rule silently stopped matching,
and SHA-256 freshness of both the inputs and the generated summary. The summary
is emitted with sorted paths, sorted framework lists and no timestamps; a clean
regeneration with an unchanged index is byte-identical.

Notes:

- The inventory is built from `git ls-files -z`, so newly created files only
  appear once they are tracked (staged/committed). **After `git add`, rerun all
  three commands** — otherwise the summary describes the pre-staging tree and
  `check-analysis.py` fails on inventory mismatch. Staging is not a commit.
- The scripts use only the Python standard library; no external `sqlite3` CLI is
  required.
- The DB is rebuilt atomically into a `.tmp` file, so a failed build never
  destroys the previous good DB.
- To change a label or add a recommendation, edit `scripts/analysis-inputs.json`
  and regenerate; never hand-edit the DB or the generated summary.

## Vocabulary

| Term | Meaning here |
|---|---|
| `monte-carlo` / `randomized-interaction-e2e` | Seeded random action sequences on the real app with invariant oracles. |
| `stateful-model-based` | Generated operation sequences compared to a reference model. |
| `property-based-testing` | Generated individual inputs checked against universal laws, with shrinking. |
| `fuzzing` | Coverage-guided malformed inputs looking for panics/hangs; nightly/crate-based. |
| `chaos` | Probability-based fault sweeps in throw-away environments; not used for deterministic CI gates. |
| `oracle_type` | Assigned intent inferred from test kind and recommendations — not parsed from test bodies. |

## DB schema

| Table | Contents |
|---|---|
| `files` | One row per tracked file: `path`, `category` (`source`, `test`, `config`, `doc-spec`, `asset`; `fixture` accepted but currently unused), `layer`, `domain`, `test_kind`, `notes`. |
| `test_files` | Executable tests, including inline Rust `#[cfg(test)]` modules (`embedded_in` points at the source file): `kind`, `framework`, `oracle_type`, `seeded`. |
| `recommendations` | One row per (file, strategy): `priority`, `invariant`, `rationale`, `effort`, `task_group`, `rule_id`. |
| `strategies` | Catalog with description, best-for, tool, cost and reference. |
| `findings` | The queries behind the headline numbers in the summary. |
| `meta` | Inventory provenance and totals. |

Classification is mechanical (path/extension rules in `build-analysis-db.py`)
plus explicit overrides in `analysis-inputs.json`. Recommendation rules are
ordered regexes with optional `targets`; the final catch-alls assign diff-scoped
mutation testing to production source and manual test-quality review to test
files. The summary's "specific-strategy coverage gaps" lists files whose only
recommendation came from a catch-all.

## Turning analysis into work

Task files are created **separately**, in `specs/tasks/T0xx-*.md`, after choosing
a wave and assigning taskpad IDs. Suggested batches are in the `task_group`
column of the summary (`DND-INVARIANTS`, `ORDER-KEYS`, `FAULT-E2E`,
`DB-DIFFERENTIAL`, `MUTATION`, …). Follow `AGENTS.md`: TDD, targeted cache
invalidation, API-based E2E setup (no `waitForTimeout()`), DB persistence
assertions for every mutating endpoint, throw-away tmpfs DB containers, and
MySQL 8.4 / MariaDB 11.4 parity.
