# CONTRACT-CHANGES.md — NestJS → Rust rewrite: intentional wire deviations

Written in T01 (contract freeze). Normative companions:
`specs/api-rewrite-rs-specs/20-api-contract.md` + `21-api-standard-shapes.md`
(the two agree; if they ever disagree, fix the disagreement — neither wins).
Contract changes after this freeze go only via T52
(spec + utoipa + `openapi.json` + typegen in the same PR).

Base path for every route below is `/api/v1/…` with the pre-version `/api/…`
kept as a deprecated same-handler alias for one release (dual-mount, NOT
redirects), then removed.

## 1. Keep vs break

| Area | Nest today | Rust rewrite | Keep or break |
|---|---|---|---|
| Transport | cookie session (`connect.sid`, 24h, `credentials:include`) | same mechanism (`tower-sessions` 0.14 + sqlx store, sliding 24h, `credentials:include`), cookie renamed to `kanpad.sid` (`__Host-kanpad.sid` in production) — the Express-derived `connect.sid` name is not carried over | **keep mechanism, break name** |
| Error shape | `{statusCode, message: string\|string[], error}` | RFC9457 `application/problem+json {type, title, status, detail, instance, errors?}` (stable `type` URIs, always-set `instance`) | **break (adopted)** |
| Validation status | 400 (per-endpoint pipes; register/login unvalidated) | 400 everywhere, with `errors[]` field→message map | **keep status, break shape** |
| Lists | `{data, total = data.length}` (projects/boards) / bare `{data: []}` (rest) | `Page<T> = {data, page, limit, total}` via count query, `?page&limit` strict-400 (`page ≥ 1`, `1 ≤ limit ≤ 100`, no clamp) | **break (adopted)** |
| Versioning | unversioned `/api/*` | `/api/v1/*` (+ deprecated `/api/*` alias one release) | **break (adopted)** |
| Naming | mixed (`boardCount`, `movedCount`, `tagId(s)`, `labelId`, `targetColumnId`, `?projectId=`) | `snake_case` everywhere (table §2) | **break (adopted)** |
| Deletes / logout | `200 {message}` (labels `DELETE` already 204) | `204` no body for ALL deletes + `POST logout` | **break (adopted)** |
| Success envelopes | `{data, message?: string}` / `{message}` | `201 {data}+Location` / `200 {data}` or `200 Page<T>` / `204`; `message` dropped everywhere | **break (dropped)** |
| Verb URLs | `/:id/archive`, `/:id/restore`, `/:id/permanent`, `/:id/sort`, `/:id/move-all` | state-field `PATCH {is_archived}`, `PATCH {sort_order}`, `POST /:id/move-cards` | **break (dropped)** |
| Throttle | global 10/min configured, never enforced (no `APP_GUARD`); logout throttled 5/min | 120 req/min per IP global + 5/min on `register`/`login` only, `/api/*` only; logout unthrottled; `/health` + `/ready` never throttled | **keep, re-scoped** |
| Password hashing | bcrypt cost-10 | Argon2id (`m=19MB, t=2, p=1`) for new hashes; bcrypt verifies pre-cutover hashes only, with same-request rehash to Argon2id | **break (adopted)** |
| Sessions across cutover | — | fresh store-owned schema + new `SESSION_SECRET` → old `connect.sid` cookies 401 → **force re-login** (no row migration) | **break** |

## 2. `snake_case` rename table

| Nest | Rewrite |
|---|---|
| `boardCount` | `board_count` (now computed for real, was stub `0`) |
| `movedCount` | `moved_count` |
| `tagId` / `tagIds` | `tag_id` / `tag_ids` |
| `labelId` | `label_id` |
| `targetColumnId` | `target_column_id` |
| `?projectId=` | `?project_id=` |
| `sort {order}` (column sort body) | `{sort_order: asc\|desc}` |
| card label alias body `{labelId}` (legacy) | `{label_id}` (legacy `{labelId}` accepted one release, then removed) |

## 3. `204` deletes (all, no body)

`DELETE projects/:id`, `DELETE boards/:id`, `DELETE columns/:id`,
`DELETE cards/:id`, `DELETE cards/:id/labels/:label_id`,
`DELETE labels/:id`, `DELETE tags/:id`,
`DELETE checklists/:id`, `DELETE checklist-items/:id`,
`DELETE notes/:id`, plus `POST /api/v1/auth/logout`.
Active-board delete → `409` state conflict (no `permanent` route).

## 4. Deleted routes (no implementation; T31 asserts absence)

| Deleted | Replacement | Absence status |
|---|---|---|
| `GET /boards/archived` | `GET /api/v1/boards?archived=true` | 400 (`:id` int-parse fail) |
| `PATCH /boards/:id/archive`, `/:id/restore`, `DELETE /:id/permanent` | `PATCH /api/v1/boards/:id {is_archived}` / plain `DELETE` | 404 |
| `GET /boards/:boardId/notes` | `GET /api/v1/notes?board_id=` | 404 |
| `PATCH /columns/:id/sort` | `PATCH /api/v1/columns/:id {sort_order}` | 404 |
| `POST /columns/:id/move-all` | `POST /api/v1/columns/:id/move-cards` | 404 |

## 5. Added routes

- `GET /api/v1/cards/:cardId/checklists → 200 {data[]}` (small-N, unpaginated).
- `PUT /api/v1/cards/:id/labels/:label_id → 200 {data: Card}` idempotent
  (keeps deprecated `POST /:id/labels` alias one release).
- `GET /health` (liveness `{status:"ok"}`, no DB) + `GET /ready` (readiness
  `SELECT 1` → `200`/`503`), both outside `/api/*`; retires `GET api/health`.
- `/swagger-ui` + `/api-docs/openapi.json`; `302 /api/docs → /swagger-ui`.

## 6. New strictness (400s the Nest build never emitted)

Auth `register`/`login` DTO decorators are dead code in Nest (no pipes on those
handlers — weak inputs reach the service today); GET query DTOs are mostly
unvalidated in Nest. The rewrite validates them (garde via `axum-valid`,
all failures 400 + `errors[]`); frontend T41* must pre-sanitize or accept
the surfaced 400:

- `register`: email + password strength (`≥ 8 chars + digit/symbol`) + password
  byte cap `≤ 72`; `login`: non-empty + byte cap only (never strength — legacy
  weak passwords must reach 401, not 400).
- `GET /api/v1/boards?project_id=abc` → 400 (Nest `parseInt` → `NaN`, filter
  silently ignored).
- `POST /api/v1/boards` blank-after-trim name → 400 (Nest `create-board.dto`
  lacks `IsNotEmpty`, `""` creates today). Same trim + min-length-1 rule on
  project/column/tag/label names, checklist-item text, board-update name.
- `?page=0`, `?limit>100`, non-integers → 400 strict (retires the notes-service
  `Math.min(limit ?? 50, 100)` silent clamp).
- Checklist-item `position`: int `≥ 0` (negatives/floats → 400).
- Notes: at most one of `board_id|project_id|card_id` (multiple → 400);
  `POST` unknown `tag_ids` → 404 (create aligns with update, which already
  throws; create silently dropped them).
- Tags update gains 409 dup-name + trim + not-empty (missing today).
- Label/tag names collide case-insensitively under `utf8mb4_unicode_ci`
  (`'Work'` vs `'work'` → 409); asserted in tests.

## 7. Ordering / query hardening

- `GET /api/v1/boards/:id` columns ordered `position ASC` (Nest loads the
  `columns` relation with no `ORDER BY`).
- move-cards source select `ORDER BY position ASC` (Nest loads source unordered;
  target order must mirror source order).
- Position writes are set-based range `UPDATE`s with `SELECT … FOR UPDATE`
  (never full-column reload+save); explicit card positions insert-with-open-gap
  (never verbatim writes that duplicate); out-of-range requests are clamped and
  the **clamped** value is written; cross-column move without position appends
  at `max+1`; column `DELETE` closes the gap in the same tx; card `DELETE`
  closes the gap in the same tx.
- Notes list: `LIKE %search%` on title with `%`/`_`/`\` escaping (bound params
  only), `ORDER updated_at DESC`, two-step IDs-then-enrich +
  `COUNT(DISTINCT n.id)` with a shared WHERE builder (never `COUNT(*)` over
  the tags join); list SELECTs exclude TEXT (`content` for notes, `description`
  for cards — `has_description` / `checklist_progress` summaries only).

## 8. Byte-level deltas (no parity owed)

- **bcrypt truncation:** passwords capped at **72 bytes** (byte-length check,
  not chars — multibyte would silently collide); bcrypt fallback truncates to
  72 bytes before verify (Nest/bcryptjs semantics).
- **Dates:** `due_date` must be ISO-8601 valid-date-or-null (JS `new Date()`
  parsing differs — ISO-8601 is pinned).
- **Email:** garde email validator approximates validator.js `isEmail`;
  borderline addresses may differ.
- **Unknown JSON fields:** ignored (serde default, no `deny_unknown_fields`) —
  matches Nest (pipes use `transform` without `whitelist`).
- **Compression:** no 1024-byte threshold (Nest `@fastify/compress` parity delta,
  accepted). Origin timeout → **503** + `Retry-After` (504 is proxy semantics).

## 9. No `/api/users` routes (see T13)

`U1 /api/users` stays **unmounted** in the rewrite — user helpers are internal
only. There is no user-listing or user-admin surface in v1.

Source parity (not a behavior break — Nest ships no user routes either):
`backend/src/users/users.controller.ts:1-6` is an empty
`@Controller('api/users')` (zero handlers); `users.service.ts:14-19`
(`findById`), `:21-26` (`findByEmail`), `:28-31` (`create`) are internal
only. The rewrite mirrors that as `backend-rs/src/features/users/*`
(internal repository helper, deliberately no `routes.rs` — `versioned_routes`
never merges a users router, so `GET`/`POST /api/v1/users` and the deprecated
`/api/users` alias all 404 from the router as JSON problem, asserted in
`tests/api/users.rs`). Query ownership stays in `features::auth::store`
(T10/T11 own the SQL + behavior coverage: `find_user_by_id`,
`find_user_by_email`, `insert_user_row`); `users::store` re-exports that
owner with zero new `query!` macros (zero `.sqlx/` entries).

Rationale for no v1 user surface: user reads go through
`GET /api/v1/auth/me` (fresh-row re-lookup; deleted → 401, demoted → 403),
admin creation via the T12 CLI. A listing/admin endpoint would be an
enumeration + privilege oracle with no Nest precedent — out of scope.
Erasure stays manual per the §11 GDPR runbook (referenced, not repeated
here).

## 10. Auth notes

- `register → 201 {data:{id,email,role}} + Set-Cookie + Location: /api/v1/auth/me`;
  `REGISTRATION_ENABLED=false → 403`; duplicate email → 409; user-create +
  6-label seed in **one transaction**; `session.cycle_id()` on register, every
  login, and privilege change (fixation defense).
- `me` + admin routes re-lookup the user row (deleted → 401, demoted → 403);
  otherwise the session payload is trusted without per-request DB lookup.
- Unknown-email login runs a dummy Argon2 verify (bcrypt-path timing delta
  accepted one release); bad credentials → 401 same shape (no enumeration).
- `served-by: nest|rust` response-header plan: implemented in T05, asserted
  in T51 (cutover detection).
- **Session cookie name (T54):** `kanpad.sid` (dev/test) /
  `__Host-kanpad.sid` (production). `connect.sid` was express-session's
  default, copied from the Nest source (`backend/src/main.ts:39`) — a Rust
  service must not name its session cookie after an Express middleware. The
  cookie **attributes are unchanged** (`HttpOnly`, `SameSite=Lax`, `Path=/`,
  `Secure` in production, never a `Domain`), the `__Host-` invariant is
  unchanged (production = `Secure` + `Path=/` + no `Domain`), and the
  frontend never names the cookie (it uses `credentials: 'include'`), so
  **no client change is required** — only the `Set-Cookie` name on the wire.
  A pre-cutover `connect.sid` cookie is not accepted (new name + new
  `SESSION_SECRET` ⇒ force re-login, as in the cutover row of §1).

## 11. GDPR erasure runbook

No self-service erasure endpoint ships in v1. Erasure is manual, owner-run:

1. `DELETE FROM users WHERE id = ?` — FK cascades remove projects, boards,
   columns, cards, labels, checklists, notes, tags owned by the user.
2. Purge rows for that user from `tower_sessions.session` (session payloads
   carry `user_id`/`email`; delete by payload match or `expiry`-sweep all rows
   and force global re-login if payload matching is unavailable).
3. Backup-retention window: erasure covers live DB + session store; time-boxed
   backups age out per the retention policy — record the request date and
   confirm the next post-window restore contains no residue.
4. Optional hardening (out of scope for the rewrite, noted for T52): scoped
   `DELETE /api/v1/auth/me` self-erasure or a `delete-user` CLI subcommand
   reusing the same cascade + session purge.

## 12. T010 — fractional `sort_key` ordering (2026-11-15)

`columns`, `cards` and `checklist_items` no longer store `position`. Each
row carries a fractional `sort_key` (`VARCHAR(255) CHARACTER SET ascii
COLLATE ascii_bin NOT NULL` — base62, LexoRank-style integer+float,
nearest-neighbour keys never exhaust precision). Every position change is now
a single-row write; siblings are never renumbered. The wire contract is
unchanged: integer 0-based `position` on the wire, COMPUTED at read (list
`enumerate` for pages/lists, correlated `COUNT(*) … sort_key < ?` for
single-row reads, per-group counters for grouped fetches) and accepted as a
target index on writes (translated to a between-neighbours key server-side).
`sort_key` never leaks to the wire.

New/changed wire semantics (additive; typegen is additive-only):

- `position` in **responses** is the computed contiguous 0-based index
  (unchanged shape, now computed).
- **Additive optional field** on `PATCH /api/v1/columns/:id` and
  `PATCH /api/v1/checklist-items/:id` bodies: `position?: number|null`
  (clamped to `[0, N-1]`, never 400 — same card-move convention; documented
  intra-entity inconsistency: checklist-item **create** still 400s on
  negatives, PATCH move clamps).
- New move endpoints: `PATCH /api/v1/columns/:id{position}` (the long-missing
  column-reorder endpoint) and `PATCH /api/v1/checklist-items/:id{position}`
  (the long-missing item-reorder endpoint) — both single-row writes.

Behaviour normalizations (this is the full list; all existing clients keep
working untouched):

- Checklist-item positions are contiguous computed indexes (were verbatim —
  an explicit-position insert used to write duplicates and a delete never
  closed gaps; holes persisted). The explicit-position create path clamps to
  `[0, N]` instead of writing verbatim.
- Duplicate positions anywhere are now impossible (`UNIQUE(parent, sort_key)`).
- Deletes never renumber siblings anywhere (`columns`, `cards`,
  `checklist_items`) — the stored key is untouched and the wire order is
  recomputed dense.
- All order queries gain a deterministic `id` tiebreak (`sort_key, id`).
- `DELETE /api/v1/columns/:id` and `DELETE /api/v1/cards/:id` no longer
  "close the gap" — same 204, same no-adjacent-write contract.
- `PATCH /:id{sort_order:asc|desc}` (columns) rewrites card keys by
  `created_at` in TWO phases (park at `tmp-<id>`, then assign even keys
  `a0…an`) — no transient unique-index violation.

Migration `0003_sort_key_fractional_ordering.sql` (single release, seconds
of downtime by policy): adds `sort_key`, backfills partitioned per parent
(`ROW_NUMBER() OVER (PARTITION BY board_id|column_id|checklist_id ORDER BY
position, id)`; row 1 → `c000`, big-endian base62 thirds, monotonic to
62³ = 238,328 rows/parent), adds `UQ_columns_board_sort_key` /
`UQ_cards_column_sort_key` / `UQ_checklist_items_checklist_sort_key`, drops
the old non-unique `(parent, position)` indexes and the `position` columns.
`.sqlx/` regenerated on MySQL 8.4 (DB `kanpad`).

Concurrency (D3): `UNIQUE(parent, sort_key)` turns race losers into `1062`.
`1213`/`1205` and **constraint-scoped `1062`** on `UQ_*_sort_key` retried
(≤5 attempts, jittered backoff; same-card-race `Restart` preserved; unrelated
unique violations never retried). Column and checklist-item appends keep the
serialized `ORDER BY sort_key DESC LIMIT 1 FOR UPDATE` contract (no 1062 path
there); neighbor reads for moves are unlocked (last-write-wins —
unique index decides). `READ COMMITTED` for the move tx as before.
Rebalance: any generated key > 64 chars → the parent's keys are rewritten
evenly in two phases (park at `tmp-<id>`, then assign) inside the caller's
tx; a forced-bloat test proves no transient unique violation and evenly
distributed final keys. Jira rebalances at 128; we catch it at 64.

Retry exhaustion (T020): lock-class errors that survive the bounded retry
(≤5 attempts) render **503** `application/problem+json` `service-unavailable`
with **`Retry-After: 2`** (busy — DB contention clears sub-second; `Retry-After`
is delay-seconds, a floor for clients). Scoped-`1062` exhaustion stays **409**
(conflict — class 23, not a serialization failure; the unique violation is
genuine). Non-retried `1213`/`1205` reach the same 503 (boundary classification
in the `Db` arm). This is wire-visible everywhere a lock-class error can
surface; the 30 s `TimeoutLayer` path is unchanged (503 + `Retry-After: 30`).

MariaDB floor moves to **11.4 LTS** (10.6 EOL 2026-07-06) — the
`backend-mariadb` CI leg runs `mariadb:11.4` and executes the
migration/backfill + ordering suites, not just fmt/clippy/`migrate run`.

## 13. T045 — `chrono` → `time` parsing deltas (2026-11-30)

The **wire format is unchanged**: every timestamp still reaches the API as
`YYYY-MM-DDTHH:MM:SS.ffffffZ` through the single `format_timestamp` choke
point, and `created_at`/`updated_at`/`due_date` remain strings (the latter
nullable). Utoipa types, column types (`DATETIME(6)`, `TIMESTAMP(6)`) and
migrations are untouched. Only the *accepted syntax* of `due_date` changes,
as characterized by a table-driven oracle captured before the port:

- **RFC 3339** with `Z`, `+00:00`, `-00:00`, `+02:00`, `-05:00` → UTC-naive,
  unchanged. Lowercase `t`/`z` and a space separator remain accepted.
- **Arbitrary separators** (`x`, `_`, `-` at byte 10) are now **rejected**:
  `time`'s `Rfc3339` would skip any one separator byte, so the parser adds
  an explicit `input.as_bytes()[10] ∈ {T, t, ' '}` guard.
- **U+2212 minus** in an offset and **variable-width numeric fields**
  (`2026-1-1T0:0:0`) are now rejected (the old parser accepted both).
- **Leap second `:60`** is accepted only at a valid stand-in
  (`2026-12-31T23:59:60Z` → `23:59:59.999999999`); the old parser accepted
  `:60` at any time of day and produced seconds ≥ 60.
- **UTC-overflow offsets:** an offset whose UTC normalization would leave
  `time`'s supported date range (e.g. `9999-12-31T23:30:00-05:00`) is now
  **rejected** instead of being accepted; the old parser accepted it. The
  conversion uses `checked_to_offset` so this is a normal validation failure,
  not a panic.
- **Fraction digits:** the RFC 3339 path accepts long fractions and keeps the
  first nine nanoseconds (encoder truncates to micros); the naive path's
  `[subsecond]` caps at 32 digits, so a 40-digit naive fraction is now
  rejected. Zero/one/six/nine-digit fractions remain accepted on both paths.
- `24:00`, impossible dates (`2026-02-30`, `2026-13-01`), whitespace, trailing
  junk, multiple dots, empty input and out-of-year-bound dates remain rejected.
- Pre-1970 `due_date` values are still accepted (`DATETIME(6)`, unlike the
  session `TIMESTAMP(6)` column, has no 1970 lower bound).

Session `expiry_date` additionally gains an **explicit MySQL-family
`TIMESTAMP(6)` predicate** (`1970-01-01 00:00:01` … `2038-01-19
03:14:07.499999` UTC) that the old ~±262k-year check never enforced; values
outside it now fail with a typed backend error.
