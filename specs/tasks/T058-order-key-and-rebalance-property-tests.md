# T058: Order-key and rebalance property tests

## Goal

Harden the fractional sort-key subsystem with generated-input laws and a
state-machine test, plus the DB-backed rebalance checks that cannot be done in a
pure model. Corrupted sort keys silently reorder every board, and head/digit
rollover bugs only appear after long operation sequences.

## Depends On

- T056 (`proptest` / tooling)
- T010 (fractional sort-key ordering), T009/T006 (dual-engine portability)

## Phase:

3

## Critical:

Yes (silent ordering corruption risk)

## Spec References

- `specs/testing-strategies/02-invariant-catalog.md` — Fractional ordering invariants
- `backend-rs/src/common/order_key.rs` — vendored fractional-indexing port, `ascii_bin` collation
- `backend-rs/src/common/rebalance.rs` — two-phase park/assign rewrite inside the caller's transaction
- `backend-rs/tests/api/sort_key_ordering.rs`, `sort_key_migration.rs`, `migrate_cli.rs`
- `backend-rs/tests/README.md` — explicit imports, ephemeral ports, per-test SQL scoping, no hand-edited `_sqlx_migrations`
- `docs/mariadb-compat.md`

## Files to Create/Modify

| File | Change |
|---|---|
| `backend-rs/src/common/order_key.rs` (`#[cfg(test)]` module) | Add `proptest` laws: for arbitrary valid keys `a < b`, `a < key_between(a,b) < b`; `keys_between(a,b,n)` returns exactly `n` strictly ordered in-bounds keys; reversed bounds swap, equal bounds error; arbitrary byte strings are rejected or valid, never panic. Keep all existing fixed vectors. |
| `backend-rs/tests/order_key_state_machine.rs` (new) | `proptest` state machine: thousands of random inserts/rebalances keep the sorted key list strictly increasing; assert head/digit rollover boundaries (`aZ`→`aa`, `az`→`b00`) and rebalance threshold behavior. |
| `backend-rs/tests/api/rebalance_db.rs` (new) | DB-backed stateful test on throw-away tmpfs containers: random key sets + concurrent inserts never violate `UNIQUE(parent, sort_key)` on MySQL 8.4 and MariaDB 11.4; `ascii_bin` byte order equals value order. |
| `backend-rs/tests/api/rebalance_fault.rs` (new, **not** `tx_retry.rs`) | Inject a failure between park and final write: the caller's transaction rolls back, original keys untouched and unique; a second run converges. T059 owns `tx_retry.rs`. |
| `backend-rs/tests/api.rs` | Register the new suites with `#[path = "api/rebalance_db.rs"] mod rebalance_db;` etc.; Cargo only knows the single `[[test]] name="api"` target. |
| `backend-rs/proptest-regressions/` | proptest's default `FileFailurePersistence::SourceParallel` path; commit failing-input files here (not `tests/order_key_regressions/`). |
| `.github/workflows/backend-rs.yml` | Provision two tmpfs DB services on distinct host ports; `wire::bind_blackbox()` is only the HTTP listener, not a DB port. |
| `docs/lessons/rust-backend.md` | Append dated lesson on generated key laws and DB-backed rebalance testing. |

## Implementation Steps

1. **TDD / harness self-test:** temporarily invert the `>` in the between-bounds check (or feed a deliberately stale model), show the generated law fails, restore, and record green. The existing fixed vectors and laws already pass on current code, so a manufactured red is required to prove the oracle works.
2. Define generators producing only valid keys (head alphabet, integer length, float part not ending in `0`) plus a separate arbitrary-byte generator for validation totality.
3. Add the `proptest` state machine with `preconditions`, `postconditions` and checked `invariants`; include a coverage gate so long-run rollover states are actually reached.
4. Add DB-backed rebalance tests: provision MySQL 8.4 and MariaDB 11.4 in tmpfs containers on distinct host ports; use `wire::bind_blackbox()` only for the API listener; explicit imports and `WHERE id = ?` scoping.
5. Add the deterministic mid-rebalance fault in the separate `rebalance_fault.rs`; assert rollback via a separate query, not an intermediate parked state.
6. Verify with `cargo test` (256 cases/law in CI, 4096 nightly), record runtime, then `git add` and regenerate `specs/testing-strategies/00-analysis-summary.md`. Leave changes uncommitted until approval.

## Constraints

- `ascii_bin` collation is load-bearing; never switch collation to make a test pass.
- Rebalance is DB behavior (`FOR UPDATE`, `UNIQUE(parent, sort_key)`, `tmp-<id>` parking) — do not pretend a pure model covers it.
- No schema or migration edits; never hand-edit `_sqlx_migrations`.
- Keep existing fixed test vectors as examples; generated tests complement, not replace, them.

## Acceptance Criteria

- [ ] Generated between-bounds, batch, collation and validation-totality laws pass with shrinking; regression files present in `backend-rs/proptest-regressions/` and replayed by `cargo test`.
- [ ] State machine covers ≥1000 operations, asserts both `aZ→aa` and `az→b00` transitions with counters >0, and uses ≤256 cases/law in CI (4096 nightly).
- [ ] DB-backed unique-constraint and rollback tests pass on MySQL 8.4 and MariaDB 11.4 in tmpfs containers; rollback verified via a separate query after the injected park-phase failure and again after the converging second run.
- [ ] New suites registered in `backend-rs/tests/api.rs`; harness self-test red/green recorded; `cargo test` finishes ≤10 min with documented Cargo env vars; summary regenerated after `git add`.
- [ ] Lessons appended to `docs/lessons/rust-backend.md`; no commit without approval.

## Notes

Created from `specs/testing-strategies/00-analysis-summary.md` P0 group `ORDER-KEYS` and the 2026-11-29 strategy review (rebalance must be DB-backed, not a pure test).
