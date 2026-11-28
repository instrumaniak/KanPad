# T064: Backend stateful store model tests and differential rollout

## Goal

Extend the T059 pilot to the remaining stores/routes and add model-based API
tests: generated CRUD/move sequences compared against a simple reference model
after every step. This closes `BACKEND-STATEFUL` (49 files) and the P1 remainder
of `DB-DIFFERENTIAL` (17) and `FAULT-BACKEND` (23).

## Depends On

- T056 (tooling)
- T059 (pilot harness, canonical projection, fault schedules)
- T063 (shared-module properties, for reused generators)

## Phase:

1

## Critical:

No

## Spec References

- `specs/testing-strategies/02-invariant-catalog.md` — Stores, routes and transactions
- `specs/testing-strategies/03-randomized-e2e-playbook.md` — action grammars and coverage gates
- `backend-rs/tests/README.md`
- `backend-rs/src/features/*/{store,routes}.rs`
- `docs/mariadb-compat.md`

## Files to Create/Modify

| File | Change |
|---|---|
| `backend-rs/tests/api/stateful_stores.rs` (new) | Reference model (`HashMap<id, entity>` + ownership + sort order) driven by generated CRUD/move commands for boards, columns, cards, checklists, labels, notes, projects, tags and users; compare after each step via API and DB. |
| `backend-rs/tests/api/differential_rollout.rs` (new) | Reuse T059's canonical projection and paired-engine harness for the remaining stores; P1 priority. |
| `backend-rs/tests/api/fault_rollout.rs` (new) | Extend T059's deterministic fail-first schedules to remaining routes/stores; assert stable error codes and no partial rows. |
| `backend-rs/tests/api.rs` | Register `stateful_stores`, `differential_rollout` and `fault_rollout` with `#[path]` mods. |
| `backend-rs/tests/README.md` | Document the shared model/projection helpers (logical id aliases from T059). |
| `.github/workflows/backend-rs.yml` | Reuse T059's tmpfs paired-engine services; no new DB topology. |
| `docs/lessons/rust-backend.md` | Append dated lesson. |

## Implementation Steps

1. **TDD / harness self-test:** use a deliberately stale reference model (skip a generated move in the model), show the divergence assertion fails, then correct the model and record green. Current code already matches a correct model.
2. Define typed commands with preconditions (create/read/update/delete/move per domain), a seeded generator, and a logged action history.
3. Drive each command against both the reference model and the real API on a throw-away tmpfs DB; assert normalized responses and persisted rows after every step.
4. Include ownership checks (no cross-user access) and idempotent PATCH assertions.
5. Roll out the differential/fault harness to the remaining stores, reusing T059 helpers — do not reimplement them.
6. Verify on MySQL 8.4 and MariaDB 11.4; record runtime, seed and action history. After `git add`, regenerate `specs/testing-strategies/00-analysis-summary.md`. Leave changes uncommitted until approval.

## Constraints

- Reuse the T059 canonical projection; never compare volatile ids/timestamps/tokens byte-for-byte.
- Explicit imports, ephemeral ports, scoped session SQL per `backend-rs/tests/README.md`.
- No schema/migration edits; no shared DBs.
- No commit without explicit approval.

## Acceptance Criteria

- [ ] Generated sequences for the 9 named domains (boards, columns, cards, checklists, labels, notes, projects, tags, users) keep normalized API response and persisted rows equal to the model via a second call/query after every step; seed + action history logged.
- [ ] Differential and fault checks pass on both engines for the non-T059 stores/routes, reusing T059's logical-id projection and fail-first schedules.
- [ ] Ownership/403 and repeated-PATCH idempotence hold for every generated id; harness self-test red/green recorded; `cargo test` ≤10 min with documented Cargo env vars.
- [ ] New suites registered in `tests/api.rs`; lessons appended; summary regenerated after `git add`; no commit without approval.

## Notes

Created from the 2026-11-29 coverage audit (`BACKEND-STATEFUL`, remaining `DB-DIFFERENTIAL` / `FAULT-BACKEND`).
