# T052: Backend: multi-db support

## Goal

Add first-class backend support for **SQLite, PostgreSQL, MySQL, and MariaDB** (3 sqlx drivers / 4 supported targets) so self-hosters can choose a DB via `DATABASE_URL`, while preserving existing API behavior and MySQL/MariaDB compatibility.

## Depends On

- **T045** (`specs/tasks/T045-backend-rust-chrono-migration.md`) must land first.
  T045 converts the datetime layer to `time`, regenerates the MySQL `.sqlx`
  cache, edits `config.rs`/`db.rs`/`session_store.rs`, and adds CI gates. This
  task rewrites all of those, so it must **rebase on and carry forward** T045's
  changes rather than overwrite them (see "Carry-forward from T045" below).
  No other task dependencies.

## Phase

- Phase 1: portability foundation (no behavior change for MySQL/MariaDB)
- Phase 2: SQLite support
- Phase 3: PostgreSQL support
- Phase 4: full parity, CI matrix, docs/hardening
- Tracking note: phases 1–4 are **internal stages of this one task**;
  `specs/tasks/status.yaml` records `phase: 1` (the entry phase), as for other
  multi-stage tasks.

## Critical

- Yes. Cross-cutting DB, migration, session, auth, tx/retry, and test-harness
  behavior; data safety and semantic parity are release-critical. Metadata is
  aligned in `specs/tasks/status.yaml`: `critical: true`, `phase: 1`,
  `depends: [T045]`. If the orchestrator decides multi-db support is not
  release-blocking, change **both** this section and status.yaml together.

## Spec References

- `AGENTS.md` (DB migration safety, MySQL/MariaDB compatibility, backend e2e DB verification, Rust test harness, git/commit rules)
- `BACKEND-RS-ORCHESTRATION.md`
- `CONTRACT-CHANGES.md` (update only if wire contract changes; target is no contract change)
- `specs/api-rewrite-rs-specs/30-db-schema.md`
- `specs/api-rewrite-rs-specs/31-live-unicode-migration.md`
- `specs/api-rewrite-rs-specs/45-ci-gates-justfile.md`
- `backend-rs/tests/README.md`
- `docs/data-migration-live.md`
- Research refs: [sqlx migrate macro](https://docs.rs/sqlx/latest/sqlx/macro.migrate.html), [sqlx Migrator](https://docs.rs/sqlx/latest/sqlx/migrate/struct.Migrator.html), [sqlx migrate config](https://docs.rs/sqlx-core/latest/sqlx_core/config/migrate/struct.Config.html), [sqlx-cli README](https://github.com/launchbadge/sqlx/blob/main/sqlx-cli/README.md)
- Web/registry-verified sqlx 0.9 facts (2026-11-30, cached `sqlx-{mysql,postgres,sqlite}-0.9.0` sources):
  - `time` is a **single global sqlx feature** shared by all three drivers. `PrimitiveDateTime` maps to MySQL `DATETIME`, Postgres `TIMESTAMP`, SQLite `DATETIME` (TEXT); `OffsetDateTime` maps to MySQL `TIMESTAMP`, Postgres `TIMESTAMPTZ`, SQLite `DATETIME` (RFC 3339 TEXT). Postgres type compatibility is strict equality — no implicit `TIMESTAMP`/`TIMESTAMPTZ` conversion.
  - Each `.sqlx/query-<hash>.json` stores `db_name`, `query`, `describe`, `hash`; `hash = SHA256(query text)` only. A second driver reusing identical SQL text **overwrites** the first descriptor; `prepare --check` validates only the one `DATABASE_URL` backend and warns about the rest as "potentially unused".
  - Compile-time `query!` macros expand to one concrete `DB` type and cannot accept a runtime `DbPool` enum; an exact `AS "col: time::…"` override emits `try_get_unchecked` (no runtime type check), so a wrong override is a silent decode error.
  - SQLite: `OffsetDateTime` TEXT is RFC 3339 (`T`/`Z`), `PrimitiveDateTime` TEXT is `YYYY-MM-DD HH:MM:SS[.f…]`; `CURRENT_TIMESTAMP` uses the latter. Mixing formats breaks lexicographic range comparisons and index use.
  - Postgres: sqlx sends `TimeZone=UTC` in the startup packet; `PgConnectOptions` has **no** `timezone()` builder. MySQL `TIMESTAMP` is 1970-01-01 00:00:01 … 2038-01-19 03:14:07 (docs vs Connector/J disagree on the last fraction); Postgres `TIMESTAMPTZ` is 4713 BC … 294276 AD; SQLite has no temporal range.

## Carry-forward from T045 (hard constraints)

- T045 lands first. T045's changes to these files are **inputs**, not work to redo: `Cargo.toml`/`Cargo.lock` (`sqlx/time`, `time >=0.3.55,<0.4`, no chrono), `deny.toml` (RUSTSEC-2026-0543 ignore deleted, `unmaintained = "all"`, `unused-ignored-advisory = "deny"`), `src/common/time.rs` (`format_timestamp(&PrimitiveDateTime)` + new UTC-naive adapter), `src/common/session_store.rs` (`checked_expiry` floor formula + boundary tests), `src/config.rs`/`src/db.rs` (MySQL `timezone("+00:00")` pin), `.sqlx/` (MySQL descriptors), and the CI grep gate / MariaDB suites.
- **Do not reintroduce `chrono`** for "convenience" in any driver module, migration comment, or test — T045's CI word-boundary grep gate scans all of `backend-rs`.
- The MySQL UTC pin moves into `db/mysql.rs` (feature-gated); do not invent a `PgConnectOptions::timezone()` and do not add a SQLite timezone. T045's `SET time_zone` tripwire stays MySQL-only.
- `checked_expiry`'s floor-to-micros formula is shared; its **MySQL `TIMESTAMP(6)` bound moves to `session_store/mysql.rs`**. Postgres/SQLite get their own bound or no bound; if identical rejection is required, keep MySQL's range as an explicit cross-backend intersection and document it in `CONTRACT-CHANGES.md`.
- All stores normalize to UTC-naive `PrimitiveDateTime` before calling `format_timestamp` (T045 adds the adapter). Do not change the `...Z` wire shape.
- T045's MySQL `.sqlx` cache is regenerated cleanly; this task owns the subsequent multi-backend strategy (no single-backend `prepare` may clobber it).

## Files to Create/Modify

### Create (expected)

- `backend-rs/migrations/mysql/0001_baseline.sql` (moved, byte-identical)
- `backend-rs/migrations/mysql/0002_convert_to_utf8mb4.sql` (moved, byte-identical)
- `backend-rs/migrations/mysql/0003_sort_key_fractional_ordering.sql` (moved, byte-identical)
- `backend-rs/migrations/postgres/0001_baseline.sql`
- `backend-rs/migrations/postgres/0002_convert_to_utf8mb4.sql` (or equivalent no-op/compat migration; preserve version intent)
- `backend-rs/migrations/postgres/0003_sort_key_fractional_ordering.sql`
- `backend-rs/migrations/sqlite/0001_baseline.sql`
- `backend-rs/migrations/sqlite/0002_convert_to_utf8mb4.sql` (or equivalent no-op/compat migration; preserve version intent)
- `backend-rs/migrations/sqlite/0003_sort_key_fractional_ordering.sql`
- `backend-rs/src/db/mod.rs` (replace/refactor current `db.rs` into module)
- `backend-rs/src/db/mysql.rs`
- `backend-rs/src/db/postgres.rs`
- `backend-rs/src/db/sqlite.rs`
- `backend-rs/src/db/dialect.rs` (small trusted SQL fragment helpers)
- `backend-rs/src/common/session_store/mod.rs`
- `backend-rs/src/common/session_store/mysql.rs`
- `backend-rs/src/common/session_store/postgres.rs`
- `backend-rs/src/common/session_store/sqlite.rs`
- Backend test compose/CI wiring for Postgres tmpfs (and SQLite job config as needed)

### Modify (expected)

- `backend-rs/Cargo.toml` - driver features (`db-mysql`, `db-postgres`, `db-sqlite`), sqlx `postgres`/`sqlite` features, feature matrix/build defaults.
- `backend-rs/Cargo.lock`, `backend-rs/deny.toml`, `.github/workflows/backend-rs.yml` (sqlx-cli install at `:309,:589`) - new drivers change the dependency/advisory graph (`deny.toml:31` uses `all-features = true`); re-derive all three `cargo deny check` forms and install sqlx-cli with all required driver features. Preserve T045's no-chrono grep gate and MariaDB suites.
- `backend-rs/src/config.rs` - backend-aware `DATABASE_URL` parsing/validation; MySQL-only charset/collation rules **and the T045 `timezone("+00:00")` pin in the MySQL branch**; SQLite path/pragmas; Postgres options (`DATABASE_URL` path at `:32,49,548-560,771-810`, `state.rs:196-203` fallback).
- `backend-rs/src/state.rs` - runtime-selected `DbPool` enum among enabled drivers; backend-aware session store construction; probe/metrics integration. Enumerate `state.rs:11,13,29,34,55-63,87-88,177-184,196-203,240-264`; preserve the invariant that the store is bound to the **same pool/database** as the app (`:78-86`, test `:240-264`).
- `backend-rs/src/main.rs` - backend-aware startup probe, migrate run/info/revert, auto-migrate, create-admin DB checks. Enumerate `:9,100,127,145-150,201,241-246,325-355,365,389,398,440,447,546-558`; `sqlx::migrate!("./migrations")` at `:127,355` becomes three static migrators selected at runtime.
- `backend-rs/src/lib.rs` - app wiring unchanged at API level; DB-state/metrics/probe plumbing backend-aware. Enumerate `:147-154,548-552,693`.
- `backend-rs/src/error.rs` - backend-neutral DB error mapping; preserve problem+json contract.
- `backend-rs/src/common/retry.rs`, `backend-rs/src/common/tx_retry.rs` - map MySQL 1213/1205/1062, Postgres 40001/40P01/23505, SQLite BUSY/LOCKED/constraint to existing retry/conflict/503 policy.
- `backend-rs/src/common/rebalance.rs`, `backend-rs/src/common/label_seed.rs`, `backend-rs/src/common/ownership.rs`, `backend-rs/src/common/card_summary.rs` - remove MySQL-only SQL assumptions where shared.
- `backend-rs/src/features/*/store.rs`, `backend-rs/src/admin.rs` - port MySQL-specific idioms (`LAST_INSERT_ID`, `INSERT IGNORE`, `ON DUPLICATE KEY`, `UTC_TIMESTAMP(6)`, `FOR UPDATE` semantics, backticks/types/casts) via backend-neutral or backend-specific implementations.
- `backend-rs/tests/README.md`, `backend-rs/tests/api/helpers.rs`, `backend-rs/tests/api/*` - backend matrix harness, same migration workflow, DB-state assertions across supported backends. `tests/api/sql_portability.rs` is **MySQL-only** (`MySqlPool`, backticks, `ON DUPLICATE KEY`, `UTC_TIMESTAMP(6)`, `@@collation_connection`, `INSERT IGNORE`) — gate it to the MySQL family, do not run it unchanged on Postgres/SQLite. Preserve T045's MariaDB additions (`cards_filters`, `cards_board_list`, four lib suites) and the `openapi_snapshot.rs` field-shape assertions. Update the ~91 `#[sqlx::test(migrations = "./migrations")]` attributes and path reads in `sort_key_migration.rs:206,235`, `migrate_cli.rs:211`, `helpers.rs:463-464`.
- `backend-rs/.sqlx/` - define and document the multi-backend prepare strategy (see Implementation Step 1b/7); never let a single-backend `prepare` overwrite descriptors from another driver. `backend-rs/migrations/` move breaks the CI pending-file gate at `.github/workflows/backend-rs.yml:342-344` — update it with the rest.
- `backend-rs/docker-compose.test.yml` and/or new compose files - MySQL/MariaDB remain; add Postgres tmpfs service.
- `.env.example`, `AGENTS.md`, deployment/docs/runbooks - 4-target self-host support and migration matrix policy.

## Implementation Steps

1. **Lock decisions & guardrails**
   - **Rebase on T045 first.** Verify its deliverables are present before starting: no `chrono` in `backend-rs` (word-boundary grep), `time >=0.3.55,<0.4`, deny policy hardened, MySQL `.sqlx` cache regenerated, CI grep gate + MariaDB suites green. Carry forward its timezone pin, `checked_expiry` formula, `format_timestamp` adapter and generated artifacts — do not revert them.
   - Confirm supported targets: SQLite, PostgreSQL, MySQL 8.4, MariaDB 11.4 (MariaDB via mysql driver, separately tested).
   - Architecture: **runtime-selectable concrete drivers** (`DbPool` enum over enabled drivers), with separate migration dirs, small dialect helper, backend-specific db/session/error modules, and runtime queries for shared code.
   - Do **not** use `Any` as primary abstraction. Do **not** make driver features mutually exclusive unless also providing a runtime-selectable multi-driver build path; self-host UX requires `DATABASE_URL` scheme selection.
   - Migration workflow must be identical in dev, testing, and prod: same backend migration source, same commands/runner semantics, same checksum/immutability rules, same fresh-DB bootstrap path. Env differences limited to connection/config only. Enumerate every hard-coded `./migrations` path (binary, ~91 test attributes, CI gate) before moving the files.

2. **Phase 1 - portability foundation (MySQL/MariaDB no-regression)**
   - Add Cargo features and sqlx `mysql/postgres/sqlite` dependencies; define build matrix and default feature policy.
   - Refactor `db.rs` into `db/` module: `DbPool` enum, connect options, probe, migrate, diagnostics, error classification hooks.
   - Move existing migrations to `backend-rs/migrations/mysql/` **byte-identically**; update migrator to backend-specific dir. Add guard test/script to assert byte identity/checksums for moved MySQL files.
   - Add `.gitattributes` rule for SQL migrations LF endings (`*.sql text eol=lf`) to prevent checksum drift.
   - Make config backend-aware: MySQL keeps `charset=utf8mb4` and `collation=utf8mb4_unicode_ci` requirements; SQLite/Postgres get appropriate validation.
   - Keep MySQL/MariaDB CI green before enabling new backends.

3. **Phase 1b - shared query/macro strategy (hard rule, not a preference)**
   - Inventory `query!`/`query_as!`/`query_scalar!` and MySQL-specific SQL idioms.
   - **Shared/runtime-selected code must use runtime `sqlx::query/query_as/query_scalar` with `&'static str` + explicit `FromRow`/`try_get` mapping or `QueryBuilder` binds.** Compile-time macros expand to one concrete `DB` type and cannot accept a `DbPool` enum. Keep SQL parameterized; no user-input interpolation.
   - If macros remain, isolate them in `#[cfg(feature = "db-*")]` per-driver modules with **dialect-distinct SQL text** (different placeholders/quoting), because the descriptor hash is `SHA256(query text)` and `db_name` is single-valued — identical text for two drivers silently overwrites one cache entry. Use exact `AS "col: time::…"` overrides per driver and remember they emit `try_get_unchecked` (no runtime compatibility check): a wrong override is a decode error, not a compile error.
   - **`.sqlx` strategy (decide here, not during implementation):** either (a) per-backend crates with separate `.sqlx` dirs and `sqlx.toml` `database-url-var` (cleanest; note `sqlx.toml` is acceptable **for T052**, T045's "no sqlx.toml" applied only to the chrono reason), or (b) one directory with guaranteed-distinct hashes, `prepare` run once per backend, CI `prepare --check` once per backend, "potentially unused" warnings treated as expected, plus a custom assertion that every expected descriptor exists. A single `prepare --check` does **not** validate other backends.
   - Allow backend-specific modules to use driver-specific queries where clarity/safety is better than forced abstraction.

4. **Phase 2 - SQLite vertical slice**
   - Implement `db/sqlite.rs`: pool options, `foreign_keys=ON`, busy timeout, WAL/journal policy for file DBs, in-memory test behavior.
   - Create SQLite migration set with logical schema parity (tables, PK/FK/unique/check/index/default/nullability semantics). Handle 0003 `ELT/DIV`/MySQL DDL with SQLite-compatible SQL.
   - **Adopt one timestamp encoding for all SQLite columns:** recommend UTC-naive `PrimitiveDateTime` TEXT (`YYYY-MM-DD HH:MM:SS.ffffff`), matching MySQL's wall-clock shape. Never mix it with RFC 3339 `OffsetDateTime` TEXT (`T`/`Z`) or compare against `CURRENT_TIMESTAMP` lexicographically — the two formats sort differently and break range comparisons and index use. Bind an application-computed UTC "now" for sweeps (SQLite has no timezone); add a regression test proving mixed formats never meet. T045's `to_utc_naive` adapter keeps `format_timestamp`'s `Z` output correct.
   - Split session store: shared MessagePack record + floor-to-micros expiry conversion; SQLite SQL for upsert (`ON CONFLICT(id) DO UPDATE`), timestamp/expiry queries, id/data/expiry column mapping. SQLite gets its own expiry bound (or none) — **do not** import MySQL's 2038 limit from `session_store/mysql.rs` unless parity is explicitly chosen.
   - Map SQLite busy/locked/constraint errors into existing retry/conflict/503 behavior; no fake row-level `FOR UPDATE`. Note sqlx decodes SQLite `INTEGER` timestamps at whole-second precision only — prefer TEXT to preserve micros.
   - Add SQLite smoke e2e and DB-state verification tests.

5. **Phase 3 - PostgreSQL support**
   - Implement `db/postgres.rs`: pool options, connect/probe/migrate, Postgres error classification. **Do not add a timezone builder** — none exists on `PgConnectOptions`; sqlx already sends `TimeZone=UTC` in the startup packet. Add a `SHOW TIME ZONE` assertion if the UTC invariant needs pinning in tests.
   - Create Postgres migration set with logical schema parity (`TIMESTAMPTZ`/`BOOLEAN`/`TEXT`/`BYTEA`/identity or serial as appropriate; explicit constraints/indexes/FKs).
   - Map `TIMESTAMPTZ` ↔ `time::OffsetDateTime` and `TIMESTAMP` ↔ `time::PrimitiveDateTime` strictly — Postgres type compatibility is equality, with no implicit conversion. Do not copy a MySQL `DATETIME` override onto a `TIMESTAMPTZ` column. `TIMESTAMPTZ` spans 4713 BC…294276 AD, so it does not inherit MySQL's 2038 bound.
   - Port dialect hotspots: placeholders/RETURNING/last insert id strategy, upserts (`ON CONFLICT`), timestamp functions, boolean/type casts, lock/tx semantics.
   - Add Postgres tmpfs compose service and CI job.

6. **Phase 4 - full store port + parity hardening**
   - Port remaining feature stores/common helpers: auth/users, boards/columns/cards, checklists/labels, notes/tags/projects, ownership/rebalance/card_summary/admin.
   - Replace MySQL-only idioms: `INSERT IGNORE`, `ON DUPLICATE KEY UPDATE`, `LAST_INSERT_ID`, `UTC_TIMESTAMP(6)`, `ROW_NUMBER()`/dialect differences as needed, backtick quoting assumptions, MySQL-specific error code downcasts.
   - Ensure tx retry kernel is backend-aware but policy-consistent (same max attempts/backoff shape unless backend requires documented difference).
   - Add schema parity/invariant tests and core API smoke matrix across all 4 targets.

7. **CI, docs, and rollout gates**
   - CI matrix: MySQL 8.4 tmpfs, MariaDB 11.4 tmpfs, Postgres tmpfs, SQLite job. Keep required MySQL/MariaDB checks. **Preserve T045's additions** when restructuring the workflow: the word-boundary no-chrono grep gate (`backend` job), the MariaDB leg's `cards_filters`/`cards_board_list` + lib suites, `cargo clean -p backend-rs`, and the `openapi_snapshot.rs` field-shape assertions. Prefer a **separate step** for T045's suites so a matrix rewrite cannot silently drop them; keep the `SET time_zone` tripwire MySQL-only.
   - Re-derive `deny.toml` after enabling driver features (`all-features = true` pulls them into the advisory graph), install sqlx-cli with all required driver features, and run the per-backend `prepare --check` forms once the multi-backend strategy is chosen.
   - Run same migration workflow in CI as dev/prod: `migrate info/run` on fresh DB and upgrade path where applicable; update the pending-file gate that counts `migrations/*.sql`.
   - Update AGENTS, `.env.example`, deployment/self-host docs, and migration runbook for 4-target support and same-workflow rule.
   - Verify before completion: `cargo fmt`, `cargo clippy -D warnings` for each `db-*` feature alone and all three enabled, backend test matrix, DB-state assertions for data-modifying endpoints, and `cargo tree --locked -i chrono` / feature checks proving no chrono reintroduction or datetime ambiguity warnings.

## Constraints

- **Same migration workflow in dev, testing, and prod.** Same backend migration source, commands/runner semantics, checksum immutability, and fresh-DB bootstrap. Env differences are connection/config only.
- **DB migration safety first.** Never edit applied migrations; never hand-edit `_sqlx_migrations`. Moving MySQL migrations must preserve bytes/checksums. Use forward-only fixes in production.
- **MySQL/MariaDB no-regression.** Existing MySQL 8.4/MariaDB 11.4 support and CI remain required.
- **Backend E2E DB-state verification.** For every data-modifying endpoint test, assert persisted state via a second API call or DB query.
- **API contract stability.** No wire contract changes unless explicitly documented in `CONTRACT-CHANGES.md`.
- **No user-input SQL interpolation.** Dialect helpers return trusted static fragments only; dynamic values are bound.
- **SQLite semantics explicit.** No fake row locking; use busy timeout/retry policy; document single-writer behavior and durability pragmas.
- **No primary `Any` abstraction.** Use concrete driver modules + thin runtime-selected enum.
- **T045 carry-forward.** Never overwrite T045's `time` migration, deny hardening, MySQL UTC pin, `checked_expiry` floor formula, wire-format adapter, regenerated `.sqlx`, or CI gates; extend them per backend instead. No `chrono` reintroduction in any driver, migration, comment or test.
- **Shared code has no compile-time DB type.** Runtime-selected paths use runtime queries only; macros, if any, live in feature-gated per-driver modules with dialect-distinct SQL text.
- **One SQLite timestamp encoding.** UTC-naive `PrimitiveDateTime` TEXT with fixed micros; never mix RFC 3339 `OffsetDateTime` with `CURRENT_TIMESTAMP` comparisons.
- **`.sqlx` ownership is explicit.** One backend's `prepare` must never silently overwrite another's descriptors; the chosen strategy is a Phase 1b decision, not an implementation-time surprise.

## Acceptance Criteria

- [ ] `DATABASE_URL` schemes for supported/enabled backends (`sqlite`, `postgres`, `mysql`/`mariadb` as applicable) select the correct backend; unsupported or disabled schemes fail with clear boot config errors.
- [ ] Same migration workflow works in dev, testing, and prod: same backend migration dirs/files, same runner/commands, same checksum/immutability rules; fresh DB bootstrap and `migrate info` clean state behave consistently.
- [ ] Existing MySQL migrations moved to `migrations/mysql/` are byte-identical; MySQL/MariaDB upgrade path remains valid.
- [ ] Per-backend migrations create logically equivalent schema invariants (tables, columns, nullability, defaults, PK/FK/unique/check/indexes, ordering-critical keys).
- [ ] Core API smoke/e2e flows pass on SQLite, PostgreSQL, MySQL 8.4, and MariaDB 11.4 with unchanged wire contract.
- [ ] Session store, auth, CRUD, ordering/rebalance, tx conflict handling, and DB error mapping have backend parity coverage.
- [ ] Data-modifying endpoint tests verify persisted DB state via a second read/query across supported backends.
- [ ] CI includes MySQL 8.4 tmpfs, MariaDB 11.4 tmpfs, PostgreSQL tmpfs, and SQLite jobs; required MySQL/MariaDB gates remain green.
- [ ] AGENTS, `.env.example`, deployment/self-host docs, and migration runbook document 4-target support, backend selection, and migration safety/same-workflow policy.
- [ ] T045's deliverables are intact and carried forward: no `chrono` anywhere in `backend-rs` (word-boundary grep gate green), deny policy still hardened, MySQL UTC pin relocated to `db/mysql.rs`, `checked_expiry` formula shared with MySQL-only bounds, `format_timestamp` wire shape unchanged, adapter used at store boundaries.
- [ ] Shared/runtime-selected code contains no compile-time `query!`-family macro; per-driver macro modules (if any) use dialect-distinct SQL text and exact `time` type overrides, with decode tests proving the override matches the column type.
- [ ] The chosen `.sqlx` strategy is documented and enforced: `prepare --check` runs for every backend, no single-backend run overwrites another driver's descriptors, and a check asserts all expected descriptor files exist.
- [ ] SQLite uses exactly one timestamp encoding; a test proves RFC 3339 `OffsetDateTime` TEXT is never compared against `CURRENT_TIMESTAMP`/`PrimitiveDateTime` TEXT; microseconds survive the round trip.
- [ ] Postgres uses `TIMESTAMPTZ` ↔ `OffsetDateTime` and `TIMESTAMP` ↔ `PrimitiveDateTime` with strict column types; a `SHOW TIME ZONE` assertion confirms UTC without a nonexistent `PgConnectOptions::timezone()`.
- [ ] All hard-coded `./migrations` paths are enumerated and updated (binary, ~91 `#[sqlx::test]` attributes, three path-reading tests, CI pending-file gate); byte-identity of moved MySQL migrations is guarded.
- [ ] `sql_portability.rs` is gated to the MySQL family; T045's MariaDB suites and `openapi_snapshot.rs` shape assertions still run in the matrix. Re-derived `cargo deny check advisories/licenses/bans` is green with driver features enabled.

## Notes

- Biggest risk is **semantic parity**, not connection plumbing: collation/case folding, timestamp precision, lock/busy behavior, upsert/conflict semantics, and migration parity.
- `query!` macros are a major portability cost: they bind to one concrete `DB`, so runtime queries are mandatory in shared code; per-driver macros need dialect-distinct SQL text because the cache hash covers only query text. Exact `AS "col: …"` overrides skip runtime type checks, so a wrong override fails at decode, not compile time.
- MySQL's `TIMESTAMP` upper fractional microsecond is documented inconsistently (8.4 docs `.499999`, Connector/J `.999999`); if the intersection bound is used for parity, pin a conservative value in a test.
- T045 must land first; this task is a **carry-forward**, not a greenfield rewrite of the same files.
- Consider splitting execution into subtasks after acceptance: T052a foundation, T052b SQLite, T052c PostgreSQL, T052d parity/CI/docs.
