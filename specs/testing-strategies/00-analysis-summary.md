# Test strategy analysis summary

> **Generated file — do not edit by hand.** Regenerate with
> `python3 specs/testing-strategies/scripts/query-analysis.py --db <db> --out specs/testing-strategies/00-analysis-summary.md`.
> The SQLite DB is disposable and is not committed; `scripts/analysis-inputs.json`
> is the durable source of truth for manual labels and recommendations.


## Inventory

795 git-tracked files were classified.


| category | files |
|---|---|
| asset | 9 |
| config | 134 |
| doc-spec | 194 |
| source | 214 |
| test | 244 |


By layer:

| layer | files |
|---|---|
| backend | 259 |
| docs | 190 |
| frontend | 331 |
| infra | 10 |
| shared | 5 |


Largest domains:

| domain | files |
|---|---|
| root | 278 |
| tasks | 57 |
| ui | 48 |
| implementation-artifacts | 41 |
| cards | 38 |
| notes | 34 |
| boards | 32 |
| components | 32 |
| e2e | 20 |
| auth | 18 |
| checklists | 18 |
| columns | 17 |
| security | 15 |
| tags | 15 |
| common | 14 |

## Test code inventory


| kind | files | frameworks |
|---|---|---|
| differential | 3 | rust_test |
| e2e | 20 | playwright |
| fixture | 13 | fixture,vitest |
| harness | 7 | playwright,rust_test,vitest |
| integration | 38 | rust_test,vitest |
| migration | 2 | rust_test |
| perf | 3 | playwright |
| snapshot | 27 | rust_test,snapshot_fixture |
| storybook | 38 | storybook |
| unit | 115 | node_test,rust_test,vitest |


Assigned oracle intent / determinism (inferred from test kind and recommendations, not parsed from test bodies):

| oracle_type | seeded | files |
|---|---|---|
| differential | no | 3 |
| example | no | 143 |
| invariant | no | 54 |
| monte-carlo | yes | 1 |
| snapshot | no | 65 |

## Recommendations by strategy


| strategy | total | P0 | P1 | P2 |
|---|---|---|---|---|
| test-quality-review | 327 | 0 | 142 | 185 |
| mutation-testing | 214 | 0 | 4 | 210 |
| property-based-testing | 77 | 1 | 16 | 60 |
| fault-injection | 74 | 3 | 57 | 14 |
| stateful-model-based | 63 | 3 | 13 | 47 |
| metamorphic-testing | 28 | 0 | 28 | 0 |
| differential-testing | 24 | 7 | 17 | 0 |
| migration-property | 15 | 3 | 12 | 0 |
| randomized-interaction-e2e | 12 | 6 | 0 | 6 |
| contract-property | 10 | 0 | 10 | 0 |
| soak-random-workload | 5 | 0 | 5 | 0 |
| fuzzing | 4 | 0 | 0 | 4 |
| visual-snapshot | 3 | 0 | 0 | 3 |
| race-scheduler | 1 | 1 | 0 | 0 |


By task group (proposed implementation batches):

| task_group | P0 | P1 | P2 | files |
|---|---|---|---|---|
| DB-DIFFERENTIAL | 7 | 17 | 0 | 24 |
| DND-MONTE | 5 | 0 | 0 | 5 |
| DND-STATEFUL | 3 | 0 | 0 | 1 |
| FAULT-BACKEND | 3 | 23 | 12 | 38 |
| MIGRATION | 3 | 12 | 0 | 15 |
| ORDER-KEYS | 3 | 0 | 0 | 2 |
| BACKEND-PROPERTIES | 0 | 11 | 9 | 20 |
| BACKEND-STATEFUL | 0 | 2 | 47 | 49 |
| CONTRACT-FAULT | 0 | 10 | 2 | 12 |
| DND-INVARIANTS | 0 | 4 | 0 | 2 |
| FAULT-E2E | 0 | 34 | 2 | 36 |
| FUZZ | 0 | 0 | 4 | 4 |
| METAMORPHIC | 0 | 23 | 0 | 23 |
| MUTATION | 0 | 146 | 312 | 458 |
| PURE-INVARIANTS | 0 | 6 | 11 | 14 |
| SOAK | 0 | 5 | 0 | 5 |
| STATEFUL-UI | 0 | 11 | 0 | 11 |
| UI-ROBUSTNESS | 0 | 0 | 130 | 124 |

## P0 recommendations (24)


| path | strategy | invariant |
|---|---|---|
| backend-rs/src/features/auth/store.rs | differential-testing | MySQL 8.4 and MariaDB 11.4 agree on random operation sequences after normalizing volatile ids, timestamps and tokens; sort_key ordering and schema introspection are byte-identical |
| backend-rs/src/features/cards/store.rs | differential-testing | MySQL 8.4 and MariaDB 11.4 agree on random operation sequences after normalizing volatile ids, timestamps and tokens; sort_key ordering and schema introspection are byte-identical |
| backend-rs/tests/api/collation.rs | differential-testing | Same inputs on MySQL and MariaDB produce byte-identical sort_key ordering and schema introspection; other fields compared after normalizing volatile values |
| backend-rs/tests/api/migrate_cli.rs | differential-testing | Same inputs on MySQL and MariaDB produce byte-identical sort_key ordering and schema introspection; other fields compared after normalizing volatile values |
| backend-rs/tests/api/sort_key_migration.rs | differential-testing | Same inputs on MySQL and MariaDB produce byte-identical sort_key ordering and schema introspection; other fields compared after normalizing volatile values |
| backend-rs/tests/api/sort_key_ordering.rs | differential-testing | Same inputs on MySQL and MariaDB produce byte-identical sort_key ordering and schema introspection; other fields compared after normalizing volatile values |
| backend-rs/tests/api/sql_portability.rs | differential-testing | Same inputs on MySQL and MariaDB produce byte-identical sort_key ordering and schema introspection; other fields compared after normalizing volatile values |
| frontend/e2e/dnd-monte-carlo.spec.ts | randomized-interaction-e2e | Extend random sequences to columns, labels, checklists and notes; record skip counts and add a >100-card fixture plus a filter-active board before asserting coverage gates for unloaded-tail and filtered drops |
| frontend/src/features/cards/card-draggable.tsx | randomized-interaction-e2e | Random mouse/keyboard drag sequences keep DOM and API in sync; no ghosts, dimmed leftovers or focus traps |
| frontend/src/features/cards/card.tsx | randomized-interaction-e2e | Random mouse/keyboard drag sequences keep DOM and API in sync; no ghosts, dimmed leftovers or focus traps |
| frontend/src/features/columns/column-card-list.tsx | randomized-interaction-e2e | Random mouse/keyboard drag sequences keep DOM and API in sync; no ghosts, dimmed leftovers or focus traps |
| frontend/src/features/columns/column-droppable.tsx | randomized-interaction-e2e | Random mouse/keyboard drag sequences keep DOM and API in sync; no ghosts, dimmed leftovers or focus traps |
| frontend/src/features/cards/drag-drop-context.tsx | race-scheduler | All enumerated interleavings of batched dragOver, query refetch and drop keep exactly one copy of each card id |
| frontend/src/features/cards/drag-drop-context.tsx | randomized-interaction-e2e | DOM-node conservation across optimistic sort, React Query refetch and drag cancel: no duplicate [data-card-id] nodes and no orphaned React-owned wrappers |
| frontend/src/features/cards/drag-drop-context.tsx | stateful-model-based | Cache equals a reference model after every dragOver/drop/cancel/refetch sequence; no stale rAF write lands after dragEnd |
| backend-rs/src/features/auth/store.rs | fault-injection | Injected DB errors/timeouts never create duplicate or partially committed rows |
| backend-rs/src/features/cards/store.rs | fault-injection | Injected DB errors/timeouts never create duplicate or partially committed rows |
| backend-rs/tests/api/tx_retry.rs | fault-injection | The existing fail-first/pass-retry trigger schedule creates exactly one row and no partial children |
| backend-rs/migrations/0001_baseline.sql | migration-property | Fresh apply equals upgrade-from-previous on both DB engines; checksums stay stable; no data loss in either direction |
| backend-rs/migrations/0002_convert_to_utf8mb4.sql | migration-property | Fresh apply equals upgrade-from-previous on both DB engines; checksums stay stable; no data loss in either direction |
| backend-rs/migrations/0003_sort_key_fractional_ordering.sql | migration-property | Fresh apply equals upgrade-from-previous on both DB engines; checksums stay stable; no data loss in either direction |
| backend-rs/src/common/order_key.rs | property-based-testing | For arbitrary valid keys a < key_between(a,b) < b; keys_between returns n strictly ordered in-bounds keys; ascii_bin byte order equals value order |
| backend-rs/src/common/order_key.rs | stateful-model-based | Thousands of random insertions/rebalances keep the sorted key list strictly increasing and stable |
| backend-rs/src/common/rebalance.rs | stateful-model-based | On a throw-away tmpfs DB, two-phase rewrite never violates UNIQUE(parent, sort_key) for random key sets and concurrent inserts |

## Specific-strategy coverage gaps (63 source/test files with only a catch-all recommendation)


- `backend-rs/benches/order_key.rs`
- `backend-rs/benches/order_key_callgrind.rs`
- `backend-rs/src/features/auth/mod.rs`
- `backend-rs/src/features/boards/mod.rs`
- `backend-rs/src/features/cards/mod.rs`
- `backend-rs/src/features/checklists/mod.rs`
- `backend-rs/src/features/columns/mod.rs`
- `backend-rs/src/features/labels/mod.rs`
- `backend-rs/src/features/notes/mod.rs`
- `backend-rs/src/features/projects/mod.rs`
- `backend-rs/src/features/tags/mod.rs`
- `backend-rs/src/features/users/mod.rs`
- `backend-rs/tests/golden/01-auth-register-201.json`
- `backend-rs/tests/golden/02-auth-register-duplicate-409.json`
- `backend-rs/tests/golden/03-auth-register-weak-password-400.json`
- `backend-rs/tests/golden/04-auth-login-200.json`
- `backend-rs/tests/golden/05-auth-login-bad-credentials-401.json`
- `backend-rs/tests/golden/06-auth-me-200.json`
- `backend-rs/tests/golden/07-auth-logout-204.json`
- `backend-rs/tests/golden/08-auth-me-after-logout-401.json`
- `backend-rs/tests/golden/09-auth-login-again-200.json`
- `backend-rs/tests/golden/10-project-create-201.json`
- `backend-rs/tests/golden/11-board-create-201.json`
- `backend-rs/tests/golden/12-board-detail-200.json`
- `backend-rs/tests/golden/13-board-list-200.json`
- `backend-rs/tests/golden/14-card-create-201.json`
- `backend-rs/tests/golden/15-card-list-200.json`
- `backend-rs/tests/golden/16-checklist-create-201.json`
- `backend-rs/tests/golden/17-checklist-item-create-201.json`
- `backend-rs/tests/golden/18-card-detail-200.json`
- `backend-rs/tests/golden/19-board-delete-active-409.json`
- `backend-rs/tests/golden/20-board-archive-then-delete-204.json`
- `backend-rs/tests/golden/21-board-blank-name-400.json`
- `backend-rs/tests/golden/22-board-unknown-id-404.json`
- `backend-rs/tests/golden/23-board-garbage-id-400.json`
- `backend-rs/tests/golden/24-pagination-page-zero-400.json`
- `backend-rs/tests/golden/25-deleted-routes-table.json`
- `frontend/.storybook/main.ts`
- `frontend/.storybook/preview.ts`
- `frontend/e2e/api-base.ts`
- `frontend/e2e/perf-helpers.ts`
- `frontend/e2e/test-utils.ts`
- `frontend/index.html`
- `frontend/public/mockServiceWorker.js`
- `frontend/src/App.tsx`
- `frontend/src/components/ui/badge/variants.ts`
- `frontend/src/components/ui/button/variants.ts`
- `frontend/src/components/ui/use-toast/context.ts`
- `frontend/src/components/ui/use-toast/hooks.ts`
- `frontend/src/components/ui/use-toast/index.ts`
- `frontend/src/features/auth/auth-context/index.ts`
- `frontend/src/features/auth/use-auth/index.ts`
- `frontend/src/features/cards/drag-disabled-context.ts`
- `frontend/src/features/checklists/index.ts`
- `frontend/src/features/notes/index.ts`
- `frontend/src/features/notes/lazy-markdown-renderer.ts`
- `frontend/src/features/notes/remark-underline.ts`
- `frontend/src/features/tags/index.ts`
- `frontend/src/lib/api/schema.d.ts`
- `frontend/src/lib/app-query-client.ts`
- `frontend/src/lib/perf-profiler.tsx`
- `frontend/src/lib/query-client-reset.ts`
- `frontend/src/main.tsx`


## Existing randomized / seeded tests


- `frontend/e2e/dnd-monte-carlo.spec.ts`


## Ranked first wave for a fault-tolerant product


1. **DND-STATEFUL (P0)** — DOM-node conservation and cache-vs-model tests at the
   `drag-drop-context.tsx` provider layer, with a bounded rAF/refetch/drop interleaving
   matrix. This is the layer where the T054 ghost-card bug actually occurred.
2. **ORDER-KEYS (P0)** — `proptest` between-bounds laws for `order_key.rs` and a
   DB-backed state machine for `rebalance.rs` on tmpfs containers; corrupted sort keys
   silently reorder every board.
3. **DB-DIFFERENTIAL + FAULT-BACKEND (P0, pilot)** — paired MySQL/MariaDB random operation
   sequences on `cards` and `auth` stores, plus the existing fail-first retry schedule in
   `tx_retry.rs`; roll out to other stores at P1 after the pilot.
4. **DND-INVARIANTS (P1)** — cheap PBT/metamorphic laws for the unchanged pure
   `drop-resolver.ts` / `drag-over-cache.ts`; do not treat these as the ghost-bug guard.
5. **FAULT-E2E + METAMORPHIC (P1)** — inject 500/429/abort/latency at drop into mutating
   E2E flows and add reorder-reversibility/filter-monotonicity relations; extend the
   Monte Carlo oracle with dedicated >100-card and filter-active fixtures before gating.
6. **MUTATION (P1/P2)** — diff-scoped Stryker (≥10.1.1 for Vitest 5) and cargo-mutants on
   production lines; review test assertions directly (mutation does not mutate tests).
7. **SOAK / FUZZ / MIGRATION (P1–P2)** — long random workloads, validation-boundary fuzzing
   (nightly crate) and fresh-vs-upgrade migration convergence on both engines.

## Findings (queries stored in the DB)


| query | result |
|---|---|
| SELECT category, COUNT(*) FROM files GROUP BY category | asset=9, config=134, doc-spec=194, source=214, test=244 |
| SELECT kind, COUNT(*) FROM test_files GROUP BY kind | differential=3, e2e=20, fixture=13, harness=7, integration=38, migration=2, perf=3, snapshot=27, storybook=38, unit=115 |
| SELECT strategy, COUNT(*) FROM recommendations WHERE priority='P0' GROUP BY strategy | differential-testing=7, randomized-interaction-e2e=6, fault-injection=3, migration-property=3, stateful-model-based=3, property-based-testing=1, race-scheduler=1 |
| SELECT f.path FROM files f WHERE category IN ('source','test') AND NOT EXISTS (SELECT 1 FROM recommendations r WHERE r.path=f.path AND r.rule_id NOT IN ('catch-all','catch-all-test')) | 63 source/test files have only a catch-all recommendation |
| SELECT path FROM test_files WHERE seeded=1 | frontend/e2e/dnd-monte-carlo.spec.ts |
