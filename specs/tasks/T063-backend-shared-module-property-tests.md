# T063: Backend shared-module property tests

## Goal

Add `proptest` laws to the shared backend modules used by every read path, so a
boundary bug is caught once at its source rather than in each endpoint. Covers
the `BACKEND-PROPERTIES` group (20 files, 11 P1). Do not duplicate the
sort-key laws in T058.

## Depends On

- T056 (`proptest` tooling)

## Phase:

3

## Critical:

No

## Spec References

- `specs/testing-strategies/02-invariant-catalog.md` — Filters, validation and pagination
- `backend-rs/src/common/{card_filters,pagination,validation,ids,time,retry,tx_retry,session_store,ownership,card_summary,label_seed}.rs`
- `backend-rs/tests/README.md`
- `docs/mariadb-compat.md`

## Files to Create/Modify

| File | Change |
|---|---|
| `backend-rs/src/common/card_filters.rs` (`#[cfg(test)]`) | Generated unicode/NUL/emoji/long-string cases: `escape_like_pattern` round-trips for literal `LIKE` search; filter parse/serialize total; label AND semantics and disjoint due-date/checklist cases. |
| `backend-rs/src/extract.rs` (`#[cfg(test)]`) | Offset pagination lives here (`PaginationParams`, `MAX_PAGE_WINDOW`): stable for an unchanged snapshot; concurrent inserts may shift pages — assert that explicitly. `common/pagination.rs` is only the `Page<T>` envelope. |
| `backend-rs/src/common/validation.rs`, `ids.rs`, `time.rs` (`#[cfg(test)]`) | Validation rejects arbitrary strings with domain errors, never panics; `ids.rs`newtypes are serde-transparent `i32` (arbitrary strings fail at deserialization, not here); `time.rs` only formats `NaiveDateTime` — assert output shape/idempotence and a parse round-trip via `chrono` in the test itself. **No UTC-offset normalization exists**; do not invent it. |
| `backend-rs/src/common/{retry,tx_retry,session_store,ownership,card_summary,label_seed}.rs` (`#[cfg(test)]`) | Generated state sequences for retry counts, session isolation, ownership checks and summary aggregation. |
| `backend-rs/proptest-regressions/` | Default proptest failure-persistence path; commit failing-input files here. |
| `docs/lessons/rust-backend.md` | Append dated lesson. |

## Implementation Steps

1. **TDD / harness self-test:** corrupt the escaping (or use a deliberately stale expectation) so the `escape_like_pattern` round-trip fails for `\`, `%` and `_`, then restore and record green. Current code already satisfies these laws.
2. Define generators for valid and adversarial inputs, including unicode, NUL, emoji, boundary integers and arbitrary-length strings.
3. Add one law per module with ≤256 cases/law in CI (4096 nightly); commit shrinking regressions to `backend-rs/proptest-regressions/`.
4. For `time.rs`, assert formatting shape/idempotence only; pin `TZ=UTC` for boundary cases and do not invent parsing/normalization the module doesn't have.
5. Verify `cargo test` on both engines where SQL is involved; use throw-away tmpfs DBs on distinct host ports and explicit imports; register any new integration suite in `backend-rs/tests/api.rs`.
6. Append lessons, regenerate `specs/testing-strategies/00-analysis-summary.md` after `git add`; leave changes uncommitted until approval.

## Constraints

- No behavior changes to validation/filter semantics; generated tests must assert the current contract.
- Pagination is offset-based; never claim cursor stability.
- No hand-edited `_sqlx_migrations`; no shared DBs.
- No commit without explicit approval.

## Acceptance Criteria

- [ ] Generated laws pass for all 11 named modules (including panic-freedom for arbitrary strings/integers in validation/ids and shape/idempotence in `time.rs`); regressions present in `backend-rs/proptest-regressions/` and replayed by `cargo test`.
- [ ] Offset-pagination stability for unchanged snapshots and shift-on-insert are asserted in `extract.rs` (plus API-level check), not assumed stable.
- [ ] Harness self-test red/green recorded; ≤256 cases/law in CI; SQL-touching modules verified on both engines in tmpfs DBs; `cargo test` ≤10 min with documented Cargo env vars.
- [ ] Lessons appended; summary regenerated after `git add`; no commit without approval.

## Notes

Created from `specs/testing-strategies/00-analysis-summary.md` group `BACKEND-PROPERTIES` after the 2026-11-29 coverage audit.
