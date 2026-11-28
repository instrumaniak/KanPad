# T062: Migration convergence and fixture properties

## Goal

Prove that KanPad's migrations are safe and reproducible on both supported
engines: a fresh apply must converge with an upgrade from the previous version,
checksums must remain stable, and no row may be lost or corrupted. Also assert
that the SQL seed fixtures used by integration tests contain no duplicate ids or
orphan rows. This closes the `MIGRATION` group (15 files, 3 P0).

## Depends On

- T056 (test tooling)
- T006, T009 (SQL portability / MariaDB CI leg)
- T010 (sort-key backfill migration `0003`)

## Phase:

1

## Critical:

Yes (data-loss risk; migration safety is a standing project rule)

## Spec References

- `specs/testing-strategies/02-invariant-catalog.md` — Migrations and fixtures
- `docs/data-migration-live.md` — live migration runbook
- `docs/lessons/data-migration.md`
- `backend-rs/tests/README.md` — no hand-edited `_sqlx_migrations`, scoped SQL
- `backend-rs/migrations/*.sql`, `backend-rs/tests/fixtures/*.sql`
- `docs/mariadb-compat.md`

## Files to Create/Modify

| File | Change |
|---|---|
| `backend-rs/tests/api/migration_convergence.rs` (new) | For each consecutive pair, build two throw-away tmpfs DBs (MySQL 8.4 + MariaDB 11.4): fresh-apply vs upgrade-from-previous. **Seed representative rows into the `0002` DB before applying `0003`** so the backfill actually transforms data. Compare a normalized schema descriptor, `_sqlx_migrations` checksums, row counts and canonical row projections. |
| `backend-rs/tests/api/fixture_invariants.rs` (new) | Apply every fixture SQL file on both engines; assert unique primary keys, valid foreign keys, correct `sort_key` format/order and no orphan rows. |
| `backend-rs/tests/api.rs` | Register both new suites with `#[path]` mods (single `[[test]] name="api"` target). |
| `.github/workflows/backend-rs.yml` | Provision two tmpfs DB services on distinct host ports; `wire::bind_blackbox()` remains the HTTP listener helper. |
| `backend-rs/tests/fixtures/*.sql` | Only if a generated check finds a defect; otherwise unchanged. |
| `docs/lessons/data-migration.md` | Append dated lesson on generated convergence checks. |

## Implementation Steps

1. **TDD / harness self-test:** corrupt one canonical row projection (or skip seeding the `0002` DB) and show the convergence assertion fails; restore, seed real rows, and record green. Applying migrations only to empty DBs makes `0003` a no-op, so the seeded case is mandatory.
2. Build paired throw-away DB containers with tmpfs storage on distinct host ports; `wire::bind_blackbox()` binds the HTTP listener only; use `WHERE id = ?` scoping for session SQL.
3. Generate the upgrade chain from the migration filenames/dependencies rather than hard-coding a single path; cover `0001`→`0002`→`0003`.
4. Assert checksums of existing migrations never change; tests never hand-edit migration SQL or `_sqlx_migrations` rows (they only apply migrations through the real runner).
5. Apply fixtures after migration and assert entity uniqueness, referential integrity and sort-key ordering; use generated id/title sets where practical.
6. Run on both engines; record runtime, seed and any divergence. After `git add`, regenerate `specs/testing-strategies/00-analysis-summary.md`. Leave changes uncommitted until approval.

## Constraints

- Development, testing and production must follow the exact same migration pattern — no test-only shortcuts.
- Never hand-edit `_sqlx_migrations`; never change an existing migration's checksum.
- `ascii_bin` collation is load-bearing for sort keys.
- All DB work in throw-away tmpfs containers; no shared dev or production DB.
- No commit without explicit approval.

## Acceptance Criteria

- [ ] For each consecutive pair `0001→0002→0003` on both engines, fresh-apply and seeded-upgrade DBs match on normalized schema descriptor, `_sqlx_migrations` checksums, per-table row counts and canonical row projections; no row is lost or corrupted.
- [ ] Tests never hand-edit migration SQL or `_sqlx_migrations`; checksums remain stable.
- [ ] Every fixture SQL file applies on both engines with unique PKs, valid FKs, no orphans and `ascii_bin`-ordered sort keys.
- [ ] New suites registered in `tests/api.rs`; harness self-test red/green recorded; `cargo test` ≤10 min with documented Cargo env vars; summary regenerated after `git add`.
- [ ] Lessons appended to `docs/lessons/data-migration.md`; no commit without approval.

## Notes

Created from `specs/testing-strategies/00-analysis-summary.md` group `MIGRATION` after the 2026-11-29 coverage audit found no task behind it.
