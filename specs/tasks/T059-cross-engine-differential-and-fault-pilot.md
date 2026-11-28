# T059: Cross-engine differential and fault pilot

## Goal

Pilot two high-risk testing strategies before rolling them out across all
stores: (1) **differential testing** of random operation sequences on MySQL 8.4
and MariaDB 11.4, and (2) **deterministic fault injection** of DB errors/timeouts
and fail-first retry schedules. Scope the pilot to the `cards` store
(sort-key/move behavior) and `auth` store (ownership/session behavior), plus the
existing `tx_retry.rs` trigger harness. Do not attempt byte-identical bodies or
raw `information_schema` output — both engines differ in ways unrelated to
product correctness. Compare canonical projections and a **normalized schema
descriptor** (table names, normalized column names/types, key columns); reserve
byte comparison for deterministic artifacts (`sort_key` strings, migration
checksums).

## Depends On

- T056 (tooling)
- T006, T009 (SQL portability, MariaDB CI leg)
- T020 (tx-retry helper), T048–T051 (board/card APIs and e2e coverage)
- Consumed by T064 (rollout) and T065 (frontend faults paired with backend assertions)

## Phase:

1

## Critical:

No (pilot; rollout to remaining stores is P1 follow-up)

## Spec References

- `specs/testing-strategies/01-strategy-catalog.md` — differential testing, fault injection
- `specs/testing-strategies/02-invariant-catalog.md` — engine parity, exactly-once, ownership, persistence
- `specs/testing-strategies/04-fault-injection-playbook.md` — deterministic schedules, safety rules
- `backend-rs/tests/README.md` — harness non-negotiables
- `backend-rs/tests/api/{tx_retry.rs,sql_portability.rs,collation.rs,errors.rs}`
- `docs/mariadb-compat.md`

## Files to Create/Modify

| File | Change |
|---|---|
| `backend-rs/tests/api/differential_pilot.rs` (new) | Generate random valid CRUD/move sequences for cards and auth; run each against paired throw-away MySQL and MariaDB containers; compare normalized responses and persisted rows. Define the canonical projection explicitly. |
| `backend-rs/tests/api/{sql_portability,collation,sort_key_ordering,sort_key_migration,migrate_cli}.rs` | These five files carry the P0 differential recommendations. Extend their example-based cases with generated sequences; keep byte comparison limited to `sort_key` ordering and migration checksums, with volatile response fields normalized and schema compared as a normalized descriptor. |
| `backend-rs/tests/api/tx_retry.rs` | Extend the existing counted MyISAM-backed `BEFORE INSERT/DELETE` trigger schedules to generated sequences; assert exactly one entity and no partial children. |
| `backend-rs/tests/api/fault_boundary.rs` (new) | Deterministic fail-first schedules for routes/errors/proxy headers/boot probes; assert stable problem+json codes without panics. |
| `backend-rs/tests/api.rs` | Register `differential_pilot` and `fault_boundary` with `#[path]` mods (Cargo only knows the single `api` test target). |
| `backend-rs/tests/README.md` | Document the canonical projection (volatile ids → logical aliases so move anchors/ownership remain comparable) and paired-engine harness invocation. |
| `.github/workflows/backend-rs.yml` | Provision two tmpfs DB services on distinct host ports; T058/T062 register their suites in `tests/api.rs` separately. |
| `docs/lessons/rust-backend.md` | Append dated lesson on differential parity and canonical projections. |

## Implementation Steps

1. **TDD / harness self-test:** corrupt the canonical projection (or inject a divergent row) and show the parity assertion fails, then restore and record green. The current engines already agree for ordinary cases, so a planted divergence is needed to prove the oracle works.
2. Define the projection: map server ids to stable logical aliases (first-seen order per user) so `before_card_id`/`after_card_id` anchors and ownership remain comparable; drop volatile timestamps/tokens, normalize error codes (not messages); keep `sort_key` byte-exact and schema as a normalized descriptor. Document it in the test file and README.
3. Build paired throw-away DB containers with tmpfs storage on distinct host ports; `wire::bind_blackbox()` binds only the HTTP listener; explicit imports only; scope session SQL with `WHERE id = ?`.
4. Add the random sequence generator with preconditions; log seed and command history; assert API and DB state after each step via a different API call or direct query.
5. Extend the five named portability test modules with generated sequences (reusing the shared harness), then extend `tx_retry.rs`'s existing failure-trigger infrastructure with deterministic schedules (`inject`, `pass`, `pass`), not probability-based faults.
6. Verify on both engines; record runtime, seed and failure reproduction steps. After `git add`, regenerate `specs/testing-strategies/00-analysis-summary.md`. Leave changes uncommitted until approval.

## Constraints

- No schema/migration edits; never hand-edit `_sqlx_migrations`.
- All fault experiments run in throw-away tmpfs DBs; no production or shared dev DB.
- Ownership and uniqueness invariants must hold for every generated id sequence.
- Do not claim byte-identical JSON bodies; compare canonical projections only.
- `AGENTS.md`: do not commit without explicit approval.

## Acceptance Criteria

- [ ] Random card/auth sequences log seed + command history; after every step canonical API response and persisted rows are verified via a second call/query on both engines (logical id aliases preserve anchor/ownership comparison).
- [ ] `sort_key` strings and migration checksums are byte-identical; schema is compared as a normalized descriptor, not raw `information_schema` output.
- [ ] Deterministic fail-first schedules for routes/errors/proxy headers/boot probes (`fault_boundary.rs`) assert stable problem+json codes, zero panics and no partial rows.
- [ ] Fail-first retry schedules via `tx_retry.rs` create exactly one entity, no duplicate or partially committed rows; persistence verified via a separate call/query.
- [ ] Harness compliance: no glob imports, HTTP ports from `wire::bind_blackbox()`, DB containers on distinct host ports with tmpfs, session SQL scoped by `WHERE id = ?`, new suites registered in `tests/api.rs`.
- [ ] Harness self-test red/green recorded; `cargo test` ≤10 min with documented Cargo env vars; summary regenerated after `git add`; lessons appended; no commit without approval.

## Notes

Created from `specs/testing-strategies/00-analysis-summary.md` P0 groups `DB-DIFFERENTIAL` / `FAULT-BACKEND` after the 2026-11-29 review narrowed the over-scoped "all stores P0" recommendation to a two-store pilot.
