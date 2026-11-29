# Invariant catalog

Derived from `00-analysis-summary.md` and the per-file recommendations in the
SQLite DB. These are the properties worth encoding as generated tests. **This
catalog is hand-maintained.** The machine-readable invariant strings behind the
recommendation rows live in `recommendation_rules[].recs[].i` in
`scripts/analysis-inputs.json`; update that file to change generated
recommendations, and update both files when adding an invariant.

## Conventions

- **Universal** — must hold after *every* generated step, not just at the end.
- **Liveness / coverage gate** — must be observed at least once per run, otherwise
  the run is invalid (prevents vacuous passes).
- **Oracle type** — values currently recorded in the DB are `example`, `invariant`
  and `monte-carlo` (one seeded test). These are *assigned intents* inferred from
  test kind and recommendations, not parsed from test bodies; `differential` and
  `snapshot` are test kinds and proposed oracle types, not yet recorded.

## Drag & drop / React Query cache (`DND-INVARIANTS`, `DND-STATEFUL`, `DND-MONTE`)

Targets: `drop-resolver.ts`, `drag-over-cache.ts`, `drag-drop-context.tsx`,
`card-draggable.tsx`, `card.tsx`, `column-card-list.tsx`, `column-droppable.tsx`,
`dnd-monte-carlo.spec.ts`.

- **Card conservation (universal):** for every column set, after any generated
  drag sequence, the multiset of card ids is unchanged; no id appears in two
  columns and no id disappears.
- **Anchor validity (universal):** a resolved `before_card_id` / `after_card_id`
  always names a card visible in the target column under the active filter.
- **Filter safety:** with filters active, a drop that would place a card past an
  unloaded tail is `blocked`, never silently appended.
- **Round-trip / metamorphic:** drag A→B then B→A restores the original order;
  a drag restricted to visible cards equals the unfiltered drag projected onto
  that subset.
- **No stale write:** a rAF-batched `dragOver` callback never writes to the cache
  after `dragEnd`; interleavings of dragOver/refetch/drop preserve exactly one
  copy per id.
- **Opacity/focus cleanup (liveness):** after each drop no wrapper retains the
  dimmed dragging style and the keyboard focus is back on a real element.
- **DOM/API agreement:** after every drag, `[data-card-id]` order equals the API's
  authoritative order for both source and target columns.

## Fractional ordering (`ORDER-KEYS`)

Targets: `backend-rs/src/common/order_key.rs`, `rebalance.rs`,
`tests/api/sort_key_ordering.rs`, `sort_key_migration.rs`.

- **Between:** for any two valid keys `a < b`, `a < key_between(a,b) < b`;
  reversed bounds are swapped; equal bounds error.
- **Batch:** `keys_between(a,b,n)` returns exactly `n` keys, strictly increasing,
  all inside `(a,b)`.
- **Long-run stability:** thousands of random inserts/rebalances keep the key
  list strictly increasing; head/digit rollover boundaries (`aZ`→`aa`, `az`→`b00`)
  never break ordering.
- **Collation:** byte order under `ascii_bin` equals numeric value order on both
  engines.
- **Two-phase rebalance (DB-backed, tmpfs container):** the park phase never
  collides with an unrewritten key under `UNIQUE(parent, sort_key)` for random
  key sets and concurrent inserts. A failure between park and final write rolls
  the caller's transaction back (original keys untouched); a second run
  converges. No parked intermediate state is externally observable.
- **Validation totality:** arbitrary byte strings are either valid keys or
  rejected with an error — never a panic.

## Filters, validation and pagination (`BACKEND-PROPERTIES`, `FUZZ`)

Targets: `card_filters.rs`, `pagination.rs`, `validation.rs`, `ids.rs`, `time.rs`,
`retry.rs`, `tx_retry.rs`, `session_store.rs`, `ownership.rs`, `label_seed.rs`.

- **LIKE round-trip:** `escape_like_pattern` escapes `\`, `%` and `_` so a search
  for arbitrary unicode matches exactly the literal substring.
- **Filter monotonicity:** adding a filter never adds results; combining labels
  is AND; `no_date` and `today` partitions are disjoint.
- **Clamp/validation totality:** `clamp_position` stays in `[0, upper]` for all
  integers; validation returns a domain error for arbitrary strings, including
  NUL, emoji and very long inputs.
- **Offset-pagination stability:** pagination is offset-based (`(page-1)*limit`),
  so an unchanged snapshot has stable, non-duplicated pages; concurrent inserts
  may shift pages, and that behavior is asserted explicitly rather than assumed
  to be cursor-stable.
- **Time normalization:** date parsing/formatting round-trips across UTC offsets
  and calendar-date boundaries used by the due-date filters.

## Stores, routes and transactions (`DB-DIFFERENTIAL`, `FAULT-BACKEND`, `BACKEND-STATEFUL`)

Targets: all `backend-rs/src/features/*/{store,routes}.rs` and the 46 test modules
under `backend-rs/tests/api/` (38 of them integration tests).

- **Engine parity:** identical random operation sequences produce identical
  status codes and persisted rows on MySQL 8.4 and MariaDB 11.4, after projecting
  out volatile ids, timestamps and random tokens. `sort_key` ordering and schema
  introspection can be compared byte-for-byte; error codes are compared, not
  engine-specific messages.
- **Exactly-once under retry:** a deterministic fail-first/pass-retry schedule
  creates exactly one entity; no partial rows survive a mid-transaction failure.
- **Ownership:** a user never reads or mutates another user's entities, for any
  generated id sequence.
- **Error mapping:** injected DB/auth failures map to stable HTTP errors without
  leaking internals or panicking.
- **Idempotence:** repeating a PATCH/move with the same payload has no further
  effect on persisted state.
- **Persistence (project rule):** every generated mutating E2E step verifies DB
  state via a different API call or direct query, not only the mutation response.

## Migrations and fixtures (`MIGRATION`)

Targets: all `backend-rs/migrations/*.sql`, `backend-rs/tests/fixtures/*.sql`.

- **Convergence:** fresh-apply equals upgrade-from-previous schema and seed data
  on both engines.
- **Checksums:** existing migration checksums remain stable; no hand edits to
  `_sqlx_migrations`.
- **No data loss:** rows present before an upgrade are still present and correctly
  typed afterwards (the `0002` utf8mb4 and `0003` sort-key backfill cases matter
  most).

## Board list, sorting and shared utilities (`PURE-INVARIANTS`)

Targets: `board-list-sort.ts`, `filter-cards-by-title.ts`,
`filter-columns-by-filters.ts`, `date-utils.ts`, `lib/utils.ts`,
`error-messages.ts`, `label-colors.ts`.

- **Permutation invariance:** sorting preserves the multiset of ids and is
  stable for equal keys.
- **Idempotence:** sorting/filtering/normalizing twice equals once.
- **Monotonicity:** enabling a filter never increases the result set; clearing
  filters restores the unfiltered order.
- **Round-trip:** parse/format and encode/decode pairs return the original value
  for all valid generated inputs.

## UI robustness (`UI-ROBUSTNESS`, `METAMORPHIC`, `SOAK`)

- **No crashes:** arbitrary interaction sequences keep error boundaries intact
  and console errors absent.
- **No focus traps:** Tab/Escape always move focus predictably, including after
  drop animations and reduced-motion settings.
- **Bounded DOM:** virtualized lists keep mounted rows bounded under long random
  scroll/drag workloads; no duplicate `[data-card-id]`.
- **Visual states:** CSS-driven states (drop-target outline, dimmed source,
  reduced motion) are verified with snapshots, not only DOM assertions.
