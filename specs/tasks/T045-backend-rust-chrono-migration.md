# T045: backend-rust chrono migration

> **STATUS: pending.** Supply-chain hygiene task. `cargo deny check advisories`
> began failing on every branch on 2026-11-17 when RUSTSEC-2026-0543
> (`chrono is unmaintained`, all versions, no safe upgrade) was issued. The CI
> remediation commit `0b18ca00` added a **bound ignore** to `backend-rs/deny.toml`
> whose removal condition is this task. That ignore is present in this tree
> (`deny.toml:96`), so CI is green *only because of the hole*; landing this task
> deletes the ignore and closes it.

## Goal

Remove `chrono` from the dependency tree entirely by migrating `backend-rs`
to the `time` crate (the advisory's recommended successor; `jiff-sqlx 1.0.0`
exists, but its docs say MySQL support is currently impossible until sqlx
exposes the needed APIs — that, not a total lack of integration, is why `time`
is the right choice here).

- sqlx feature `chrono` → `time` (sqlx 0.9 supports both. With both enabled the
  `query!` macros fall back to `time` **with an ambiguity warning** — see
  `sqlx-core/src/type_checking.rs:209-225` and `sqlx-macros-core/src/query/output.rs` —
  which is exactly why the session store needed its chrono bridge and the
  feature stores carried `AS "col: chrono::NaiveDateTime"` overrides). After the
  swap there is exactly one datetime crate in the tree.
- MySQL mapping after the swap: `DATETIME(6)` ↔ `time::PrimitiveDateTime`
  (`time` 0.3.54 renamed this type to `PlainDateTime`; the non-deprecated alias
  still exists at 0.3.55 and is removed in the next breaking release — staying
  `<0.4` is therefore required), `TIMESTAMP(6)` ↔ `time::OffsetDateTime`.
- **The wire data format is frozen.** Every timestamp reaches the API as
  `format_timestamp(...)` output — `YYYY-MM-DDTHH:MM:SS.ffffffZ` (micros always
  present, trailing `Z`). Timestamps remain `String`/`Option<String>` in the
  `ToSchema` derives, so **no schema, field, or type shape changes**.
- **Generated artifacts WILL change (decided 2026-11-28):** `openapi.json`
  currently contains 9 `chrono` occurrences and `frontend/src/lib/api/schema.d.ts`
  contains 5, all copied from ToSchema doc comments (`boards/types.rs:187,225`,
  `labels/types.rs:41`, `tags/types.rs:38`, `projects/types.rs:101`). Removing
  the word from those comments requires regenerating both files; the resulting
  diff must be **description text only**. This is explicitly allowed — the old
  "byte-identical generated files" requirement was unsatisfiable alongside the
  "zero chrono in comments" requirement.
- **No database migration.** Column types are unchanged; only the Rust-side
  decode/encode types change.
- `deny.toml`: delete the RUSTSEC-2026-0543 ignore **and its comment block**
  (`deny.toml:47-49,77-96`); re-derive the policy with the three CI commands.

## Reachability (authoritative command, 2026-11-28)

Run `git grep -nw chrono -- backend-rs` to regenerate this inventory. Current
state: **65 lines across 19 `src/` files**, **20 real lines across 3 `tests/`
files** (plus 1 false positive, below), 2 in `Cargo.toml`, **7 lines / 8 tokens
in `deny.toml`**, 6 in `Cargo.lock`, 4 in `.sqlx/`, 9 in `openapi.json`, and 5
in `frontend/src/lib/api/schema.d.ts` (113 lines under `backend-rs` total). The
`deny.toml` figure is 7, not 9 — 9 is the combined `Cargo.toml` + `deny.toml`
count.

- `src/common/`: `time.rs`, `session_store.rs`, `validation.rs`,
  `card_summary.rs`, **`card_filters.rs`** (9 refs: `DueDateBoundaries` fields,
  `due_date_boundaries_now`, `due_date_boundaries_at(chrono::DateTime<Utc>)`,
  `chrono::Days` ×2, and a test fixture — there are **no `.bind()` calls** in
  this file).
- `src/features/`: `boards/{store,types}.rs`, `cards/{store,types,routes}.rs`,
  `checklists/store.rs`, `columns/store.rs`, `labels/{store,types}.rs`,
  `notes/store.rs`, `projects/{store,types}.rs`, `tags/{store,types}.rs`.
- `tests/api/`: `sql_portability.rs` (4 binds),
  **`cards_board_list.rs`** (12 binds), **`cards_filters.rs`** (4 refs),
  `metrics.rs:159` (false positive: the word `ASYNCHRONOUSLY` contains
  "chrono"; `grep -i chrono` will never reach zero — use `-w` or `\b`).

## Depends On

None technically. **Base assumption:** the bound ignore from `0b18ca00` is
already in `deny.toml` (confirmed in this tree). If it is absent on the landing
branch, this task lands together with it.

**Sequencing:** T045 must land **before** T052
(`specs/tasks/T052-backend-multi-db-support.md`); T045 itself does not depend on
T052. T052 rewrites `db.rs`, `config.rs`, `session_store.rs`, the `.sqlx` cache
and CI — all of which T045 touches — so T052 must rebase on and carry forward
T045's changes rather than overwrite them (see handoff notes in
"Pre-implementation checks" #4/#7 and the Files table).

## Phase

1

## Critical

No. The bound ignore keeps backend CI green; this removes a supply-chain hole
and a stale, task-bound policy exception — it is not a release blocker by
itself. `status.yaml` keeps `critical: false`.

## Spec References

- `backend-rs/deny.toml` — `[advisories] ignore` (RUSTSEC-2026-0543; removal
  condition = this task) and the file's own rules (`:3-5`, `:21-24`, `:43-53`):
  the policy is **derived, not guessed**, and the allow-list must be re-derived
  from fresh runs after any dependency change.
- RUSTSEC-2026-0543 — chrono unmaintained (INFO, issued 2026-11-17, all
  versions, no patch); successors `jiff`, `time`. Verified at
  `https://rustsec.org/advisories/RUSTSEC-2026-0543`. `cargo tree --locked -i
  chrono` exiting **101** with "did not match any packages" is the success
  signal, not a failure.
- **RUSTSEC-2026-0009** — `time` >=0.3.6, <0.3.47: moderate-severity DoS via
  stack exhaustion in all `parse` APIs (CVE-2026-25727 / GHSA-r6v5-fh4h-64xc;
  exploitable path is RFC 2822, which this task does not use, but the version
  floor must still exclude it). Fixed in 0.3.47; 0.3.48 (and 0.3.50) yanked;
  current lock is 0.3.55. Verified at
  `https://rustsec.org/advisories/RUSTSEC-2026-0009`.
- cargo-deny config (web-verified): 0.22.0 changed the `unmaintained` default
  from `all` to `workspace` (CI pins 0.20.2), so `unmaintained = "all"` must be
  **explicit**; `unused-ignored-advisory` was added in 0.19.0 (default `warn`).
  Both are accepted by 0.20.2. See the cargo-deny CHANGELOG and
  `https://embarkstudios.github.io/cargo-deny/checks/advisories/cfg.html`.
- `time` parsing/formatting (web-verified): rename in 0.3.54
  (`https://github.com/time-rs/time/blob/main/CHANGELOG.md`); `Rfc3339` skips
  one arbitrary separator byte by design since 0.3.37 (`parsable.rs`, comment
  "RFC3339 allows any separator"); `[subsecond]` is OneOrMore by default (1+
  digits, past the 9th discarded, capped at 32 since 0.3.48). See
  `https://time-rs.github.io/book/api/format-description.html`.
- `jiff-sqlx` (web-verified): only PostgreSQL and SQLite are supported; MySQL
  "appears impossible until SQLx exposes some APIs" —
  `https://docs.rs/jiff-sqlx/latest/src/jiff_sqlx/lib.rs.html`.
- sqlx 0.9 docs (Context7 `/transact-rs/sqlx/v0.9.0`): the `time` feature is
  "date and time types from the `time` crate (alternative to `chrono`, which is
  preferred by `query!` if both enabled)"; `sqlx.toml` `preferred-crates` is NOT
  needed **for T045's chrono reason** once chrono is fully removed. No
  `sqlx.toml` exists in this repo; T052 may legitimately introduce one for
  multi-backend macro configuration (the `time` feature is global across all
  three drivers). An exact `AS "col: time::…"` override is emitted as
  `try_get_unchecked` — a wrong override is a decode error, not a compile error.
- `backend-rs/src/common/session_store.rs:36-49` — module docs explain the
  `OffsetDateTime` → `chrono::NaiveDateTime` bridge this task deletes.
- `backend-rs/src/common/time.rs` — `format_timestamp`, the single wire choke
  point (duplicate golden assertions also live in `boards/types.rs:263` and
  `projects/types.rs:139`).
- `backend-rs/.sqlx/` — **85 query descriptors + `.gitkeep` = 86 git-tracked
  files**; CI compiles from them with `SQLX_OFFLINE=true` and validates them
  with `sqlx prepare --check`. See `specs/tasks/T009-*.md` and
  `.github/workflows/backend-rs.yml:401-410`.
- Generated artifacts: `backend-rs/openapi.json`,
  `frontend/src/lib/api/schema.d.ts`, `frontend/package.json` (`gen:api`),
  `.github/workflows/backend-rs.yml:523-528,680-688`.
- GitHub Actions: `backend-rs.yml:159-288` (existing grep gates — add the
  chrono absence gate there), `:401-410` (`sqlx prepare --check`, online in
  practice), `:523-528` (openapi diff), `:634-652` (MariaDB explicit test
  list), and `backend-rs/tests/api/openapi_snapshot.rs:27-79` (byte/shape
  snapshots).
- Pool configuration: `backend-rs/src/config.rs:587-599` and `src/db.rs:48-59`
  currently set no session time zone — the UTC invariant must be enforced
  here, not only asserted in tests.
- `specs/tasks/status.yaml:278-283` — T045 is recorded **phase 1**, pending
  (the earlier "phase 0" note was wrong).
- `docs/lessons/rust-backend.md` — **chosen** lesson destination (ci-quality
  cross-reference allowed in the entry).
- `CONTRACT-CHANGES.md` — where any parsing behavior delta is recorded.

## Pre-implementation checks (resolve before coding)

These decisions are made here so the implementer does not guess:

1. **Generated artifacts:** regenerate `openapi.json` from the rewritten
   comments, then regenerate `schema.d.ts` with `npm run gen:api`. Verify the
   diff is description text only — any type/schema/field change is a failure.
   Because "regenerate twice, diff is empty" also passes for a *wrong* shape,
   add explicit field-shape assertions in `tests/api/openapi_snapshot.rs`
   (see "GitHub Actions deliverables" below) and require them green.
2. **`card_summary.rs`:** **keep** the three `AS "col: chrono::NaiveDateTime"`
   overrides, changing only the type name to `time::PrimitiveDateTime`. There is
   no `build_query_as` in this file — the second path is `QueryBuilder::build()`
   plus explicit `try_get::<chrono::…>` calls at `:350-358`, which must also be
   changed. Keeping the overrides makes the new query hash deterministic and
   avoids re-litigating sqlx's datetime ambiguity.
3. **Parsing characterization first (TDD oracle):** there are **no**
   `parse_due_date` unit tests to port, and `validation.rs:379-398` covers only
   3 accept cases. Before touching either function, capture the current
   chrono behavior in a **table-driven test whose rows are
   `input → accept/reject → normalized microseconds`** (an input list alone is
   not a pass/fail oracle), and require the table green against the old code
   before porting. Rows must cover: `Z`, `+00:00`, `-00:00`, `+02:00`,
   `-05:00`, lowercase `t`/`z`, space separator, arbitrary separators (`x`,
   `_`, `-`), U+2212 minus in the offset, date-only, naive with **no
   fraction**, `.5`, `.123456`, `.123456789`, >32 fractional digits,
   variable-width numeric fields (`2026-1-1T0:0:0`), `24:00`, leap second
   `:60` both at a valid month-end stand-in and at an arbitrary time of day,
   `""`, `not-a-date`, leading/trailing whitespace and trailing junk, multiple
   dots, `2026-02-30`, `2026-13-01`, and pre-1970 / out-of-year-bound dates.
   Intended contract: RFC 3339 with any offset → UTC-naive via
   `dt.to_offset(UtcOffset::UTC)` before extracting `.date()`/`.time()`;
   date-only → midnight; naive → unchanged; fractions beyond 6 digits
   truncate to micros **in sqlx `encode_time`** (`nanosecond()/1000`), not in
   the parser — do not assert that `parse_due_date` returns micros.
   **Important:** `[subsecond digits:6]` is *exactly* six digits and would
   reject today's no-fraction and `.5` inputs. Use two format descriptions —
   `[year]-[month]-[day]T[hour]:[minute]:[second]` and the same plus
   `.[subsecond]` (one-or-more digits) — with a **literal `T`** (do not add
   space/`t` naive formats, which would widen accepted input), or an
   equivalent strategy that passes the table. `time`'s `Rfc3339` skips one
   arbitrary separator byte (`input.get(1..)` in `parsable.rs`), so
   pre-validate `input.as_bytes()[10] ∈ {b'T', b't', b' '}` rather than
   silently widening accepted inputs. Verified deltas to pin explicitly:
   chrono accepts `:60` at **any** time of day, time only at a valid leap
   stand-in (yielding `23:59:59.999999999` vs chrono's nanos ≥1e9);
   chrono accepts U+2212 and variable-width numeric fields, time does not;
   time caps `[subsecond]` at 32 digits. Record every deliberate delta in
   `CONTRACT-CHANGES.md`; do not claim byte-for-byte parity where it is false.
   Keep the characterization tests as green-before behavior guards, not only
   as a compile-failure "red".
4. **Session expiry:** delete the chrono bridge but **keep a `time`-native
   helper** (rename `to_naive_utc` → `checked_expiry`) that truncates to
   microseconds and returns the typed `Error::Backend` for out-of-range
   instants. **Correction to the earlier analysis:** the existing
   `to_naive_utc` (`session_store.rs:244-252`) rejects via
   `chrono::DateTime::from_timestamp_micros`, whose range is ~±262k years —
   its "outside the range of a MySQL TIMESTAMP" error is effectively
   unreachable and does **not** enforce `TIMESTAMP(6)`'s real bounds
   (1970-01-01 00:00:01 … 2038-01-19 03:14:07 UTC). `checked_expiry`
   must therefore implement an **explicit, stated predicate** for those bounds
   (or a deliberately documented new one in `CONTRACT-CHANGES.md`) with
   boundary tests for just-in/just-out-of-range values. **Scope this bound to
   the MySQL family** — put it in `session_store/mysql.rs` when T052 splits the
   store: Postgres `TIMESTAMPTZ` spans 4713 BC…294276 AD and SQLite has no
   temporal range, so a shared helper carrying MySQL's 2038 limit would be
   wrong for two of four targets. Keep it as the deliberate cross-backend
   *intersection* only if identical rejection behavior is required. MySQL 8.4
   docs list the upper fraction as `.499999` while Connector/J uses `.999999` —
   pick one conservative documented value and pin it in a test. Preserve the original
   floor formula `unix_timestamp() * 1_000_000 + nanosecond()/1000` — dividing
   `unix_timestamp_nanos()` by 1000 truncates toward zero and makes pre-1970
   expiries 1µs late. Bind the resulting `OffsetDateTime` directly (native
   sqlx encode). Keep the helper private: integration tests must use
   `OffsetDateTime::now_utc()`, not `checked_expiry`. The two unit tests at
   `session_store.rs:277-303` (instant kept, nanos truncated) cover only
   in-range/truncation and do not prove range enforcement. The nanosecond
   fixture does **not** break `create_then_load_round_trips`: `load()` decodes
   the `rmp_serde` blob containing the original `expiry_date` (`:118-120`,
   `:178-195`, `:326`), not the truncated column — so a DB-level truncation
   assertion is still required on **both** engines to verify real persistence.
5. **Version floor:** pin `time = { version = "0.3.55", features = ["parsing",
   "formatting", "macros"] }` (caret `"0.3.55"` = `>=0.3.55,<0.4`, equivalent
   to the explicit multi-comparator form) — plain `"0.3"` permits versions
   affected by RUSTSEC-2026-0009. Staying `<0.4` also keeps the
   `PrimitiveDateTime` alias available. Never enable `local-offset` or
   `now_local`; only `now_utc` is used.
6. **TDD "red" definition:** `format_timestamp` changes signature, so the old
   unit test fails to *compile*, not to assert. That is acceptable red for a
   signature refactor, but supplement it with behavior-level guards that fail
   on *wrong new behavior* (separator, offset→UTC, truncation, leap-second
   delta) and keep the characterization table green-before. Update all three
   golden assertions (`common/time.rs`, `boards/types.rs:263`,
   `projects/types.rs:139`) and add an endpoint-level response assertion so the
   wire shape is pinned through JSON, not only through the helper.

   **Cross-backend adapter (handoff to T052):** define one backend-neutral
   helper alongside `format_timestamp` — either
   `format_offset_timestamp(&OffsetDateTime)` or a
   `to_utc_naive(&OffsetDateTime) -> Option<PrimitiveDateTime>` conversion used
   at the store boundary. **Use `checked_to_offset`, not `to_offset`:** the
   latter PANICS when the UTC wall clock leaves `time`'s `Date` range (a
   user-supplied `9999-12-31T23:30:00-05:00` reaches it from a request), so the
   checked form turns it into a validation failure. T052's Postgres `TIMESTAMPTZ` columns decode to
   `OffsetDateTime`, and existing call sites such as
   `.as_ref().map(format_timestamp)` (`cards/store.rs:635`) are exact-type-
   sensitive; without an adapter here, ~50 call sites would be edited twice.
   Every store should normalize to UTC-naive `PrimitiveDateTime` before calling
   `format_timestamp`; the literal `Z` stays correct because the value is
   already UTC.
7. **MySQL/MariaDB session time zone (security invariant — enforce, do not
   merely assert):** sqlx encodes `OffsetDateTime` as UTC wall-clock components
   and decodes `TIMESTAMP` with `assume_utc()`
   (`sqlx-mysql-0.9.0/src/types/time.rs:15-36,183-208,282-289`), and the session
   sweep uses `UTC_TIMESTAMP(6)`. No pool-timezone pin exists today
   (`config.rs:587-599`, `db.rs:48-59`; grep for
   `timezone|time_zone|after_connect` in `src/` returns zero). Set
   `MySqlConnectOptions::timezone("+00:00")` in **both** connect-options
   branches (URL and `DB_*`), validate/override an explicit `DATABASE_URL`,
   and add a boot assertion on `settings.connect_options()`. In tests, sample
   `@@session.time_zone` on **several concurrently acquired** pooled
   connections (a single `fetch_one` samples one arbitrary connection and
   cannot prove "pooled connections"); keep harness pools UTC (they bypass app
   config) and add a source-tripwire for `SET time_zone`. Document that
   `UTC_TIMESTAMP(6)` comparisons are sound only under this pin.

   **Handoff to T052:** this is a **MySQL-only** invariant. When `db.rs` becomes
   `db/{mysql,postgres,sqlite}.rs`, move the pin into the MySQL connect-options
   builder (feature-gated) and do not attempt a `PgConnectOptions::timezone()`
   — no such method exists (sqlx forces `TimeZone=UTC` in the Postgres startup
   packet); SQLite has no timezone concept and must use UTC-naive values by
   convention. Keep the `SET time_zone` tripwire MySQL-only.

## GitHub Actions deliverables (in scope for T045)

CI must be green **for the right reasons** after this task, not vacuously
green. The following are part of T045's definition of done.

**P0 — load-bearing; the task cannot close without them:**

1. **Delete the bound ignore** at `deny.toml:47-49,77-96` and re-run all three
   `cargo deny check` forms green without it (not aged out).
2. **Harden `backend-rs/deny.toml:36-41` explicitly** — with cargo-deny 0.22's
   `workspace` default, a transitive chrono reintroduction would otherwise
   pass silently:
   ```toml
   [advisories]
   version = 2
   yanked = "deny"
   unmaintained = "all"              # 0.22 changed the default to "workspace"
   unused-ignored-advisory = "deny"  # an ignore that suppresses nothing is a hole
   ```
   Keep the 0.20.2 pin at `backend-rs.yml:483` in T045; bumping cargo-deny is a
   separate follow-up (0.22.x adds `patched`/`advisory-withdrawn` diagnostics).
3. **Add a word-boundary "no chrono" grep gate** to the `backend` job after the
   existing grep gates (`backend-rs.yml:159-288`, before `:290`):
   ```yaml
   - name: grep gate — no chrono in backend-rs / generated schema
     run: |
       set -euo pipefail
       hits="$(git grep -nw chrono -- backend-rs frontend/src/lib/api/schema.d.ts || true)"
       [ -z "$hits" ] || { echo 'FAIL: chrono re-introduced:'; echo "$hits"; exit 1; }
       echo 'OK: no chrono in backend-rs or generated schema'
   ```
   `-w` is mandatory: `ASYNCHRONOUSLY` at `metrics.rs:159` must stay untouched;
   `grep -i chrono` can never reach zero. Optional companion (inverted test —
   `cargo tree -i chrono` *fails* when the package is absent):
   `if cargo tree --locked -i chrono >/dev/null 2>&1; then exit 1; fi`.
4. **MariaDB leg (`:634-652`):** add `cards_filters` and `cards_board_list` API
   suites (must-do), and preferably the lib suites `common::card_filters`,
   `common::time`, `common::validation` and the new `cards/types` module.
   Preserve the mandatory `cargo clean -p backend-rs` at `:631`.
5. **Extend `tests/api/openapi_snapshot.rs`** (after `:79`) with field-shape
   assertions: `created_at`/`updated_at` remain `type: "string"` and `required`
   across the seven affected schemas, and `due_date` remains a string (plain
   or in a nullable union) and not `required`. This makes a *wrong but
   consistently regenerated* artifact fail; `gen:api --check` alone cannot.

**P1 — same-PR clarity cleanup:**

6. Relabel/remove the dead `SQLX_OFFLINE: "true"` on the `prepare --check` step
   (`:408-410`): sqlx-cli 0.9 forces `SQLX_OFFLINE=false` on its inner
   `cargo check`, so that gate is online against DB `kanpad`. Add comments
   documenting the offline/online split (clippy + openapi offline; llvm-cov
   and MariaDB online; MariaDB tests flip back to `"true"` because `cargo test`
   builds test binaries the check step did not).

**Out of scope / separate follow-ups:** `cargo bench --locked`, job
`timeout-minutes`, `workflow_dispatch`, action-pin convergence, cargo-deny
caching; and the frontend axe issue — already fixed in this tree by
`0b18ca00` (`--label-blue: #2563EB` in `frontend/src/index.css:72-75`), so no
CSS change belongs in T045 (which forbids frontend source edits other than
the generated `schema.d.ts`).

## Files to Create/Modify

| File | Change |
|---|---|
| `backend-rs/Cargo.toml` | sqlx `chrono` → `time`; `time = { version = "0.3.55", features = ["parsing", "formatting", "macros"] }`; delete `chrono = "0.4"` |
| `backend-rs/Cargo.lock` | Regenerated with a **minimal, reviewed diff** (no unrelated downgrades/upgrades); `chrono` and unused transitive deps gone — `cargo tree --locked -i chrono` exits **101** ("did not match any packages") on success, and `cargo tree --locked -d` must not show a second `time` version |
| `backend-rs/deny.toml` | **Delete** the ignore entry *and* the chrono/T045 comment block (`:47-49,77-96`); update the header; add `unmaintained = "all"` and `unused-ignored-advisory = "deny"`; re-derive with `cargo deny check advisories/licenses/bans` |
| `src/common/time.rs` | `format_timestamp(&time::PrimitiveDateTime)`; fixed-micros shape via `time::format_description!` (`[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:6]Z` — `[subsecond digits:6]` is intentionally exact for *formatting*); fixture rebuilt with `time` constructors; **add** the backend-neutral `to_utc_naive`/`format_offset_timestamp` adapter for T052's `TIMESTAMPTZ` rows |
| `src/common/session_store.rs` | Delete chrono bridge, replace with `time`-native private `checked_expiry` (floor-to-micros using the original formula + **explicit, tested** `TIMESTAMP(6)` bounds — **MySQL-family only**, to move to `session_store/mysql.rs` in T052); bind `OffsetDateTime` natively for upsert and `expiry_date > ?`; rewrite module docs to describe the present; fixtures move to `time`; add DB-level truncation assertion and out-of-range boundary test |
| `tests/api/sql_portability.rs` | 4 binds → `OffsetDateTime::now_utc()` (`checked_expiry` is private; integration tests cannot call it) |
| **`tests/api/cards_board_list.rs`** | 12 `chrono::NaiveDateTime` binds → `time::PrimitiveDateTime` |
| **`tests/api/cards_filters.rs`** | 4 refs (`chrono::Days`, `NaiveDateTime` bind) → `time::Duration`/`PrimitiveDateTime` |
| `tests/api/metrics.rs:159` | Leave the `ASYNCHRONOUSLY` comment alone; switch AC grep to a word-boundary form (see above) |
| `src/common/validation.rs` | `validate_due_date`: RFC 3339 via `OffsetDateTime::parse(&Rfc3339)` (with separator guard); `YYYY-MM-DD` via `time::Date::parse` + `Time::MIDNIGHT`; naive via the two-format `PrimitiveDateTime::parse`; add the characterization table |
| `src/features/cards/types.rs` | `parse_due_date` → time-based, same conversion rules; **add** the missing unit-test module (there is none today) |
| `src/features/cards/routes.rs:221` | `Option<Option<chrono::NaiveDateTime>>` → `PrimitiveDateTime` (line 216 in the old note was wrong; `:111,:227` call sites need no edit but must stay compiling) |
| **`src/common/card_filters.rs`** | `DueDateBoundaries` fields, `due_date_boundaries_at`, `chrono::Days`, struct fields and test fixture → `time` (no `.bind()` calls to convert); keep session SQL scoped `WHERE id = ?` |
| `src/common/card_summary.rs` | Struct fields, 3 `AS "…: chrono::NaiveDateTime"` overrides **and** the `try_get::<chrono::…>` calls at `:350-358` → `time::PrimitiveDateTime`; module doc |
| `src/features/{boards,cards,checklists,columns,labels,notes,projects,tags}/store.rs` | `use chrono::NaiveDateTime` → `use time::PrimitiveDateTime`; struct fields; `FromRow` derives unchanged; comment-only hits (`:14`, `:21`, `:28`, `:31`, etc.) rewritten |
| `src/features/{boards,projects}/types.rs` | Unit-test fixtures → `PrimitiveDateTime::parse` with equivalent format descriptions; golden wire assertions updated; ToSchema doc comments rewritten (drives generated artifacts) |
| `src/features/{cards,labels,tags}/types.rs` | Remaining chrono refs incl. ToSchema doc comments (`labels/types.rs:41`, `tags/types.rs:38`) |
| **`backend-rs/.sqlx/`** | **Clean-regenerate and commit.** Delete all `.sqlx/*.json` first (`prepare` rewrites the cache but does not necessarily remove old-hash files), then regenerate; `query-ca87f8eaf…json` contains the old `chrono::NaiveDateTime` aliases and must appear as a deletion in `git status`. Changing SQL text changes the SHA-256 hash. Run against scratch MySQL 8.4 with DB named `kanpad`; do not rely on scratch compose's default `kanpad_rs_test` |
| `backend-rs/openapi.json` | **Regenerate** (`SQLX_OFFLINE=true cargo run --locked --offline -- export-openapi`); diff must be description text only, no schema/type/field changes |
| `frontend/src/lib/api/schema.d.ts` | **Regenerate** (`npm run gen:api` from `frontend/`); diff must be comment text only; no frontend source changes |
| `src/config.rs`, `src/db.rs` | Set `MySqlConnectOptions::timezone("+00:00")` in **both** connect-options branches (URL and `DB_*`), validate/override explicit `DATABASE_URL`, add a boot assertion on `settings.connect_options()`; add `SET time_zone` tripwire. All of this is MySQL-only and must be **carried forward into `db/mysql.rs`** when T052 replaces `db.rs`; do not let the refactor revert it |
| `tests/api/openapi_snapshot.rs` | Add timestamp field-shape assertions (`created_at`/`updated_at` string + required, `due_date` string/nullable) so a wrong-but-reproducible regeneration cannot pass; runs inside `cargo llvm-cov` |
| `.github/workflows/backend-rs.yml` | Add the word-boundary **no-chrono grep gate** to the `backend` job; add `cards_filters`/`cards_board_list` (and preferably the four lib suites) to the **MariaDB leg's** explicit test list (`:634-652`); relabel the dead `SQLX_OFFLINE` on `prepare --check` (`:401-410`); preserve `cargo clean -p backend-rs` at `:631` |
| `CONTRACT-CHANGES.md` | Add a dated T045 **§13** entry (§8 is already "Byte-level deltas" at `CONTRACT-CHANGES.md:115`; the existing document ends at §12) listing the exact parsing deltas (leap-second stand-in, arbitrary separator rejection, fraction digit cap, offset handling, variable-width fields) and explicitly state the wire format is unchanged |
| `docs/lessons/rust-backend.md` | Dated, tagged lesson: out-of-band advisory breakage; `format_timestamp` choke point; `.sqlx` cache regeneration; `time` version floor |
| `specs/tasks/status.yaml` | T045 → `done`; keep/confirm `phase: 1`, `critical: false`, `depends: ~` |

**Must NOT appear in the diff:** any `chrono` in code or comments (verified with
a word-boundary grep), any DB migration or `.up.sql`/`.down.sql`, seconds-precision
truncation, re-adding `chrono` "just for tests", `Tz`, `local-offset`/`now_local`,
**any schema/type/field-shape change in `openapi.json` or `schema.d.ts`**, and
any change to frontend source (only the generated `schema.d.ts`).

## Implementation Steps

Before every Rust command (AGENTS.md / `BACKEND-RS-ORCHESTRATION.md`):

```bash
export CARGO_HOME=/mnt/mint/home/raziur/CodeLab/Personal/AITestLab/.cargo-home
export CARGO_TARGET_DIR=/mnt/mint/home/raziur/CodeLab/Personal/AITestLab/.cargo-target-kanpad
```

1. **Baseline.** Reproduce with `DATABASE_URL=<scratch MySQL> cargo deny check
   advisories`; confirm no other advisory fires. Then run all three CI forms
   (`advisories`, `licenses`, `bans`) so the re-derived policy is green on
   arrival. Repeat `cargo check --locked --workspace --all-targets` offline
   (`SQLX_OFFLINE=true`) against the committed cache as a clean starting point.
2. **Characterize parsing (oracle before change).** Add the table-driven tests
   from "Pre-implementation checks" #3 against the current chrono code and
   record actual `accept/reject → micros` outputs, especially leap seconds,
   separators, U+2212 and `[subsecond]` digit counts. Require the table green
   *before* porting; keep it as a behavior-level green-before guard, not only a
   compile-failure "red".
3. **Manifest + atomic source conversion (ordering fix).** Edit `Cargo.toml`
   and regenerate `Cargo.lock`, then convert **all** source/test files
   (steps 4–7) and clean-regenerate `.sqlx` (step 9) **before the first
   `cargo check`**. Deleting `chrono = "0.4"` while any `chrono::` reference or
   stale descriptor remains is a hard compile error, so there is no
   checkable intermediate state. Do **not** add `sqlx.toml` **for T045's chrono
   reason** — none exists and `preferred-crates` is unnecessary once chrono is
   gone (T052 may need one for multi-backend macros). Keep the lock diff
   minimal and confirm `cargo tree --locked -d` shows no duplicate `time`.
4. **Wire choke point.** Rewrite `format_timestamp` and all three golden
   assertions red→green. Add an endpoint-level wire-shape assertion and run
   the oracle table against the new code.
5. **Session store + portability + timezone pin.** Replace the chrono bridge
   with the private `checked_expiry` (explicit `TIMESTAMP(6)` bounds, original
   floor formula); bind `OffsetDateTime` natively; update module docs;
   change `sql_portability.rs` binds to `OffsetDateTime::now_utc()`; add
   DB-level truncation + multi-connection time-zone assertions on both engines;
   set `MySqlConnectOptions::timezone("+00:00")` in **both** pool-config
   branches and add the boot assertion.
6. **Parsing paths.** Port `validate_due_date`, `parse_due_date` and
   `cards/routes.rs:221` using the recorded oracle; record every deliberate
   delta (leap second, separator, digit cap, U+2212, variable-width fields) in
   `CONTRACT-CHANGES.md`.
7. **Stores & row structs — one atomic conversion, not per-piece checks.**
   (a) `common/card_filters.rs`; (b) `common/card_summary.rs` incl. the
   `try_get` calls and the three `AS "…"` overrides; (c) the eight feature
   stores including bare tuple/return-type signatures (e.g. `notes/store.rs:424`,
   `projects/store.rs:125`, `cards/store.rs:225,257,663-680,886-888`);
   (d) comment-only hits. `FromRow` derives stay unchanged. Verify `FromRow`
   and the query builder against a live scratch DB **after** the whole
   conversion plus cache regeneration — any remaining `chrono::` reference
   is a hard error, so "verify after each piece" is impossible.
8. **Delete the ignore, re-derive policy.** Remove `deny.toml:47-49,77-96`;
   add `unmaintained = "all"` and `unused-ignored-advisory = "deny"`; run all
   three `cargo deny check` commands green. If licenses/bans change after the
   `time` feature additions, add justified entries in the same PR.
9. **Regenerate caches and artifacts (MySQL-only cache).** Delete `.sqlx/*.json`,
   then `cargo sqlx prepare --workspace --all -- --all-targets` on scratch MySQL
   with DB `kanpad`; verify `git status` shows the stale `query-ca87f8eaf…json`
   deletion **if that descriptor is still present** (T052 may remove the query
   first — do not make the assertion depend on a file that no longer exists);
   run `cargo sqlx prepare --check --workspace --all -- --locked --all-targets`;
   regenerate `openapi.json` and `schema.d.ts` and verify the diffs are
   text-only **and** the new field-shape assertions in
   `tests/api/openapi_snapshot.rs` are green. Note for T052: the descriptor
   hash is SHA-256 of the **query text only** and each file records a single
   `db_name`, so a second backend cannot reuse the same SQL text without
   overwriting this cache.
10. **Full gate (exact CI forms).** `cargo fmt --check`; `cargo clippy --locked
    --workspace --all-targets -- -D warnings -A clippy::pedantic` (offline,
    from committed `.sqlx`); `cargo llvm-cov --locked --workspace --all-targets
    --fail-under-lines 85 --summary-only` (online against migrated DB — the
    cache is validated by `prepare --check`, not here); openapi export diff;
    `npm run gen:api -- --check`; `npx tsc --noEmit -p tsconfig.app.json`;
    and the new grep gate and openapi field-shape assertions. Relabel the dead
    `SQLX_OFFLINE` on `prepare --check` (online in practice).
11. **Both engines.** MySQL `backend` job full gate; MariaDB leg: `cargo clean
    -p backend-rs` then `SQLX_OFFLINE=false cargo check --locked --workspace
    --all-targets`, plus its explicit list (`common::session_store`,
    `sql_portability`, `auth_session`, `sort_key_migration`,
    `sort_key_ordering`, `cards_move`, `cards_crud`, `columns_sort`,
    `columns_move_cards`, `columns_crud`, `checklist_items`,
    `e2e_columns_cards`, `query_plans`) **plus the newly added**
    `cards_filters` and `cards_board_list` API suites and the lib suites
    `common::card_filters`, `common::time`, `common::validation` and
    `features::cards::types`. Verify a merge-ref CI run is green on both.
    Assert `@@session.time_zone` on several concurrently acquired pooled
    connections. The `cargo clean -p backend-rs` is mandatory — without it the
    MariaDB online-check gate passes vacuously.
12. **Close out.** Lesson in `docs/lessons/rust-backend.md`; `status.yaml` T045
    → `done` **only after approval/merge** (otherwise leave it pending while
    changes stay staged); **no commit without explicit approval**.

## Constraints

- Wire data format frozen (`format_timestamp` output shape is the contract);
  Utoipa **types** unchanged; generated artifact diffs are description text only.
- No schema/migration changes; `sessions.expiry_date` stays `TIMESTAMP(6)`,
  all `created_at`/`updated_at`/`due_date` stay `DATETIME(6)`.
- Microseconds preserved everywhere (truncation, not rounding — verified in
  sqlx-mysql `encode_time`); UTC only, no `Tz`, no `local-offset`/`now_local`;
  MySQL session `time_zone` pinned structurally to `+00:00` in both pool-config
  branches (not merely asserted in tests).
- One datetime crate afterwards (`time` >=0.3.55); `chrono` absent from code,
  comments, `Cargo.lock` and `.sqlx`.
- MariaDB 11.4 + MySQL 8.4 both green; `sqlx prepare --check` is part of done
  (a green local `cargo test` alone is insufficient).
- Global DoD; no commit without approval.

## Acceptance Criteria

- [ ] `git grep -nw chrono -- backend-rs` → zero hits (code **and** comments);
      `git grep -nw chrono -- frontend/src/lib/api/schema.d.ts` → zero hits;
      `cargo tree --locked -i chrono` exits **101** with "did not match any
      packages" (success), `cargo tree --locked -d` shows no duplicate `time`,
      and `Cargo.lock` has no chrono. Lock diff is minimal and reviewed.
- [ ] `cargo deny check advisories` passes **without** the RUSTSEC-2026-0543
      ignore (deleted, not aged out), and `licenses`/`bans` are green;
      `deny.toml` explicitly sets `unmaintained = "all"` and
      `unused-ignored-advisory = "deny"`.
- [ ] A word-boundary **no-chrono grep gate is present in CI** (`backend` job),
      fails on `git grep -nw chrono -- backend-rs frontend/src/lib/api/schema.d.ts`,
      and is green after the task; `ASYNCHRONOUSLY` at `metrics.rs:159` remains
      untouched (proof the gate uses `-w`, not `-i`).
- [ ] Wire contract: `format_timestamp` unit test asserts
      `2026-10-11T12:34:56.123456Z`, including in `boards/types.rs:263` and
      `projects/types.rs:139`, plus an endpoint-level JSON assertion. The
      backend-neutral `to_utc_naive`/`format_offset_timestamp` adapter exists
      (checked, returning `Option`), has a unit test proving an `OffsetDateTime`
      with a non-UTC offset formats to the same `...Z` wire shape, and proves
      that an out-of-UTC-range value is rejected instead of panicking.
- [ ] `openapi.json` and `schema.d.ts` regenerated; `git diff` shows only
      description/comment text, no schema/type/field changes;
      `npm run gen:api -- --check` and `export-openapi` diff are empty after
      regeneration. No frontend source file changed. The new
      `tests/api/openapi_snapshot.rs` field-shape assertions pass, so a
      wrong-but-consistently-regenerated artifact would fail.
- [ ] `.sqlx/` regenerated and committed: no descriptor mentions `chrono`,
      stale `query-ca87f8eaf…json` removed **if present**, `cargo sqlx prepare
      --check` green (MySQL cache only — T052 owns the multi-backend strategy).
- [ ] DATETIME ↔ `PrimitiveDateTime`, TIMESTAMP ↔ `OffsetDateTime` decode
      verified on MySQL 8.4 (full gate) and MariaDB 11.4 (explicit suite list
      plus `cards_filters`/`cards_board_list` and the four lib suites, including
      `sql_portability` session upsert, session-store round-trip, sub-microsecond
      truncation and `@@session.time_zone` on **several concurrently acquired**
      pooled connections); `sqlx prepare --check` remains MySQL-only by design.
- [ ] **UTC time zone is enforced in code**, not just in tests: both
      `connect_options()` branches set `timezone("+00:00")`, an explicit
      `DATABASE_URL` is validated/overridden, a boot assertion exists, and a
      `SET time_zone` source-tripwire is present.
- [ ] Parsing characterization table green **before and after** the port with
      explicit `input → accept/reject → micros` rows, including leap-second
      stand-in vs arbitrary `:60`, U+2212, >32 fractional digits, variable-width
      fields, 24:00, whitespace/junk and pre-1970 dates; every deliberate delta
      pinned by a test and recorded in `CONTRACT-CHANGES.md`; RFC 3339 with
      offset → UTC-naive, date-only → midnight, naive with 0/1/3/6/9 fractional
      digits accepted as before; the separator guard is covered by a failing
      case with separator `x`.
- [ ] `checked_expiry` rejects just-out-of-range instants with typed
      `Error::Backend`, keeps the floor-to-micros formula for pre-1970 input, and
      the DB-level sub-microsecond truncation assertion passes on both engines.
      Its MySQL `TIMESTAMP` bounds are documented as MySQL-family-only and
      written so T052 can relocate them to `session_store/mysql.rs` without
      imposing the 2038 limit on Postgres `TIMESTAMPTZ` or SQLite.
- [ ] `cargo fmt --check`, clippy (with `--locked … -A clippy::pedantic`),
      `cargo llvm-cov --locked … --fail-under-lines 85 --summary-only`, and
      `sqlx prepare --check` all green; all CI grep gates still green.
- [ ] Lesson appended to `docs/lessons/rust-backend.md` and a dated T045 **§13**
      entry added to `CONTRACT-CHANGES.md`; `status.yaml` T045 → `done` only
      after approval/merge, otherwise left pending with changes staged
      (no commit without explicit approval).

## Notes

**Why `time`, not `jiff`:** `time` 0.3.55 is already in the tree and sqlx 0.9
decodes `DATETIME`/`TIMESTAMP` natively with its `time` feature. `jiff-sqlx`
1.0.0 documents that only PostgreSQL and SQLite are supported and that MySQL
"appears impossible until SQLx exposes some APIs"; `time` is also the
advisory's own recommended successor. Pin >=0.3.55, <0.4 to avoid
RUSTSEC-2026-0009 **and** keep the `PrimitiveDateTime` alias (removed in the
next breaking release). This replaces one advisory-gated crate with another —
it is not a claim that attack surface is eliminated.

**Why not just keep the ignore:** it is a task-bound hole in the supply-chain
gate, and the file header forbids stale ignores. **Web-verified:** cargo-deny
0.22.0 changed the default `unmaintained` scope from `all` to `workspace`
(0.21.0 still fails on both direct and transitive), so a transitive chrono
reintroduction would pass silently under a newer local binary; CI pins 0.20.2.
`unmaintained = "all"` and `unused-ignored-advisory = "deny"` are therefore
**mandatory explicit config**, not "consider" items (both are supported by
0.20.2; `unused-ignored-advisory` defaults to `warn`). Keep the 0.20.2 pin in
T045; bumping cargo-deny is a separate follow-up.

**Watch out:** with both `time` and `chrono` enabled sqlx 0.9 emits an
ambiguity warning and falls back to `time`; do not land an intermediate state
where both are enabled and stores split across two crates. The `AS "col: …"`
overrides in `card_summary.rs` are the last fossils of that world.

**Local dev DB:** scratch MySQL 8.4 on `backend-rs/docker-compose.test.yml`
port 3337 (tmpfs), with a `kanpad` database created explicitly for
`sqlx prepare`; MariaDB 11.4 is on 3338. Never use the dev database.

**CI context:** the advisory arrived out-of-band — main, dev and both
dependabot PRs went red simultaneously with zero code changes. The frontend axe
failure (markdown-preview link contrast, `936513b3`) is **already fixed in this
tree** by `0b18ca00` (light-theme `--label-blue` → `#2563EB` in
`frontend/src/index.css:72-75`) and is out of scope for T045, which forbids
frontend source edits other than the generated `schema.d.ts`. See the
"GitHub Actions deliverables" section for the CI changes that **are** in
scope.

## Lessons

(pending — record: RUSTSEC-2026-0543 arrived out-of-band and red-lighted
main + dev + two dependabot PRs simultaneously; a green-yesterday CI is not
evidence of a green-today one. The `format_timestamp` choke point kept the wire
shape stable, but ToSchema doc comments leak crate names into `openapi.json`
and `schema.d.ts`, so "generated files untouched" was never compatible with
"zero chrono in comments". A committed `.sqlx/` cache must be regenerated when
query overrides change, and a `time` version floor of plain `"0.3"` can
silently reintroduce a vulnerable parser. Also record: cargo-deny's 0.22
`unmaintained` default change means a local binary can report a misleading
green, so scope settings must be explicit; `time`'s `Rfc3339` deliberately
accepts any single separator byte, so a validator needs its own byte-10 guard;
and `PrimitiveDateTime` was renamed in 0.3.54, not 0.3.55. Finally, CI gates
built only on "regenerate twice, diff is empty" cannot catch a wrong-but-
consistent regeneration — pin field shape explicitly, and enforce security
invariants (UTC session time zone) in code, not only in tests.)
