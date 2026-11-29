# T055: column header: show count & drag to move

## Goal

In board view, show the number of cards in each column header (e.g.
`Pending 2`, omitted when zero), and let a user reorder columns by dragging a
dedicated grip handle in the column header. Backend support already exists:
`PATCH /api/v1/columns/{id} {position}` clamps to `[0, N-1]` (where `N` is the
number of columns on the board) and rewrites one sort key — no API/schema/
migration/DB changes are needed. This task is built on the modern
`@dnd-kit/react` stack from T054.

## Depends On

- T054 (modern `@dnd-kit/react` migration — do not implement T055 against
  legacy dnd-kit). T054 is implemented; do not re-litigate its locked decisions
  (see "Locked decisions" below).
- T053 (anchor-based card DnD under search/filters must remain unchanged)
- T049, T050 (`total_cards` / `matching_cards` count semantics and filtered
  query keys)

## Phase

1

## Critical

No

## Prerequisite check (before any TDD work)

The local checkout may still have legacy-only `@dnd-kit` packages installed
(`core`, `sortable`, `utilities`, `accessibility`), while `package.json` pins
the 0.5.3 family (`@dnd-kit/{react,dom,collision,abstract,helpers}`). Run first:

```bash
cd frontend && npm ci && npm ls @dnd-kit/react @dnd-kit/dom @dnd-kit/abstract @dnd-kit/helpers @dnd-kit/collision
```

Confirm one resolved `0.5.3` per family, and confirm `isSortableOperation` is
exported from the installed `@dnd-kit/react/sortable` types before relying on
it. Without this step the first `npm run test` / `build` will fail on unresolved
imports and the validation gate is meaningless.

## Spec References

- `AGENTS.md` (frontend conventions, TDD, E2E DB-persistence rule, lessons)
- `frontend/CONVENTIONS.md` (targeted React Query invalidation; capture state
  at interaction start; no `waitForTimeout`; API-based E2E setup)
- `specs/tasks/T054-upgrade-from-dnd-kitcore-to-dnd-kitreact.md` (source of the
  locked decisions below)
- `specs/tasks/T053-anchor-based-card-dn-d-under-active-board-searchfilters.md`
- `frontend/src/features/columns/{column-header.tsx,column.tsx,column-droppable.tsx,use-columns.ts,use-columns.test.tsx,columns.api.ts}`
- `frontend/src/features/cards/{drag-drop-context.tsx,drag-drop-context.test.tsx,card-draggable.tsx,use-cards.ts}`
- `frontend/src/features/boards/board-view/board-view.tsx`
- `frontend/src/lib/api/schema.d.ts` (`ColumnResponse.total_cards`,
  `matching_cards`, `position`; `UpdateColumnInput.position`)
- `frontend/e2e/{columns.spec.ts,drag-drop.spec.ts,test-utils.ts,api-base.ts}`
- UX research (2026-11-28): NN/g drag-and-drop (grab handle, grabbed feedback,
  drop preview), Zendesk Garden (grip handle, simplified preview, empty
  placeholder), Chrome UI guidance (`touch-action` scoped to handle, keyboard
  alternative), dnd-kit MultipleLists/virtualized sortable stories.

## Verified assumptions (no change needed)

These were checked against the installed/published 0.5.3 types and the backend
source; implementers can rely on them:

- `useSortable` (`@dnd-kit/react/sortable`) accepts `id`, `index`, `type`,
  `accept`, `group`, `data`, `collisionDetector`, `transition`, `plugins`,
  `disabled` and returns `ref` / `handleRef` / `isDragging` / `isDropping`.
  `isSortable` and `isSortableOperation` are re-exported from the same module.
  There is no `SortableContext` in modern dnd-kit.
- `arrayMove(array, from, to)` (`@dnd-kit/helpers`) is remove-then-insert; the
  moved column ends at index `to`, and `from === to` returns the original array.
- `DragOverlay` supports `children: ReactNode | ((source) => ReactNode)`.
- Backend `position` is **zero-based** (`schema.d.ts:1252-1254`,
  `backend-rs/src/features/columns/store.rs`). `routes.rs:267-280` computes
  `others = fetch_column_keys_in_board(board, Some(id))` (N−1 siblings), clamps
  to `[0, others.len()]`, and writes one between-neighbours sort key. Therefore
  `position = target index` is correct and there is no off-by-one.
- `columnQueryKey(boardId, filters)` (`use-columns.ts:41-44`) returns
  `['columns', boardId]` or `['columns', boardId, normalized]`; `['board',
  boardId]` is the real `useBoard` key and must be invalidated too because
  `BoardDetailResponse.columns` carries `ColumnSummary.position`.
- `column-order-${id}` does not collide with `column-${id}`;
  `getColumnIdFromDndId()` parses only the latter.
- Backend enforces ownership on `PATCH /columns/{id}` (`fetch_column_owned`
  join on `b.user_id`) and validates/clamps `position` server-side, so there is
  no IDOR or injection surface introduced by this task.

## Locked decisions (post-T054 — do not deviate without a spike)

1. **No `Feedback.configure({feedback: 'none'})`.** T054 removed it after a
   spike: in 0.5.3, `feedback: 'none'` leaves `data-dnd-dragging` off the
   overlay and library CSS hides it. Use the default `Feedback` configuration;
   the overlay is rendered by the `DragOverlay` render-prop. An earlier draft
   of this task said to "keep" that config — that instruction is void.
2. **No `OptimisticSortingPlugin` for any sortable.** T054 proved the plugin's
   `insertAdjacentElement` relocates React-owned DOM nodes and leaves ghost
   duplicates after a React Query refetch. Extract the module-level empty
   `plugins` constant from `card-draggable.tsx` into a shared module and pass it
   to both card and column sortables. All ordering lives in the React Query
   cache via rAF-batched `setQueryData`; `event.preventDefault()` remains in
   `onDragOver` for every drag.
3. **Keep the default collision detector.** T054 locked "keep the modern
   default"; `closestCenter` was explicitly rejected because it can pick a
   column over a nested card. Column sortables therefore declare `type:
   'column'` / `accept: 'column'` and do **not** set `collisionDetector`.
   A per-target `closestCenter` spike is allowed only as a separate, documented
   amendment with a collision test; it is not part of T055.
4. **Column drag state is captured synchronously at drag start**, mirroring
   T053's `activeKeyRef` / `initialColumnsRef` rule. Refs are never refreshed
   from current props/filters mid-drag.
5. **The column branch is first** in `onDragStart`, `onDragOver`, `onDragEnd`
   and both `useDragDropMonitor` hooks, before any `!activeData?.card` guard,
   which would otherwise swallow column drags.
6. **Exactly one PATCH per committed drag**, issued in `onDragEnd` only. Never
   call `updateColumn` from `onDragOver` or from a per-pointer-move listener.
   No-op, cancel, and dropped-outside cases issue zero PATCHes.

## Task breakdown (three increments, all in this file)

These are independently shippable with separate definitions of done. Land them
in order; each increment leaves the suite green.

| Increment | Scope | Definition of done |
|---|---|---|
| **T055a — header count** | `column-header.tsx`, `column-header.test.tsx`, a Storybook story for count states, pass `filterActive` from `Column` | Count visible/hidden/filtered correct; unit + storybook tests green; no DnD code touched |
| **T055b — reorder core** | `column.tsx`, `board-view.tsx`, `use-columns.ts`, `use-columns.test.tsx`, `drag-drop-context.tsx` handler branches, collision wiring, `drag-drop-context.test.tsx` | Pointer reorder works with one PATCH, optimistic cache write, rollback, no-op skip; card path unchanged; unit tests green |
| **T055c — UX & E2E** | overlay preview, keyboard/touch/a11y/reduced-motion, `column-reorder.spec.ts`, budget + lessons | AC fully met; E2E on MySQL 8.4 and MariaDB 11.4 tmpfs; budget within cap |

## Files to Create/Modify

| File | Change | Increment |
|---|---|---|
| `frontend/src/features/columns/column-header.tsx` | Render the `N` count next to the name (no separator dot); add `GripVertical` drag handle (`data-testid="column-drag-handle"`) wired to `handleRef`; keep rename/menu buttons as ordinary click targets; accept `filterActive` and grip props | T055a/b |
| `frontend/src/features/columns/column-header.test.tsx` (new) | Count shown/hidden, filtered vs total count, sr-only accessible label, name button keeps its name, handle presence/aria | T055a |
| `frontend/src/features/columns/column-header.stories.tsx` (new) | Stories for total, filtered, and zero count states | T055a |
| `frontend/src/features/cards/card-draggable.tsx` (shared constant) | Extract `NO_SORTING_PLUGINS` to a shared module (e.g. `frontend/src/features/cards/sortable-plugins.ts`) and import from both card and column sortables | T055b |
| `frontend/src/features/columns/column.tsx` | Call `useSortable` for the column root (`id: 'column-order-${id}'`, `index`, `type: 'column'`, `accept: 'column'`, `data: {columnId}`, shared empty `plugins`, reduced-motion `transition`); attach `ref` to root and `handleRef` to the grip; hide handle when one column; pass `filterActive` to `ColumnHeader` | T055b |
| `frontend/src/features/boards/board-view/board-view.tsx` | Extract a shared `BoardColumns` component used by both mobile and desktop maps; pass `index` to each column; keep `AddColumnButton` outside sortable items (cancel/no-op target) | T055b |
| `frontend/src/features/columns/use-columns.ts` | Add standalone `useReorderColumn({boardId, activeKey})`: `useMutation` around `updateColumn(id, {position})` only, captured-key optimistic reorder, targeted invalidation, rollback + toast on failure | T055b |
| `frontend/src/features/columns/use-columns.test.tsx` | Cover payload (exactly `{position}`), optimistic reorder, targeted invalidation, failure rollback, session-epoch guard, serialized submissions | T055b |
| `frontend/src/features/cards/drag-drop-context.tsx` | Add column branch in all handlers + monitor; add `activeColumnRef`/`columnOrderRef`/`submittingRef`; extend `KeyboardSortController`; render compact column preview in the single `DragOverlay` render-prop; keep card path unchanged | T055b/c |
| `frontend/src/features/cards/drag-drop-context.test.tsx` | Column reorder commit, no-op same index, cancel/null-target rollback, card handlers ignore column drags, one-PATCH assertion, keyboard reorder + Escape | T055b/c |
| `frontend/e2e/column-reorder.spec.ts` (new) | API-based board/columns/cards setup; mouse-drag grip; DOM order **and** persisted id order/positions via GET before and after reload | T055c |
| `frontend/e2e/columns.spec.ts` | Rewrite the stale `.bg-muted` + `waitForTimeout()` count test to use API data and `data-testid="column-card-count"` | T055c |
| `docs/lessons/frontend.md` | Append dated, tagged implementation lessons (and the `## Lessons` section below) | T055c |

## Implementation Steps (TDD — red, green, refactor per step)

### T055a — header count

1. Add `column-header.test.tsx` first. Cases (concrete test names):
   - `renders matching_cards when filterActive even when cards.length differs`
   - `renders total_cards when filterActive is false`
   - `omits the count badge when the authoritative count is 0 but embedded cards exist`
   - `announces "2 matching cards" via sr-only text under filters and "2 cards" otherwise`
   - `keeps the name button's accessible name as the column name`
   - `truncates a 255-character name without pushing the badge out`
   Fixtures must deliberately make `cards.length` differ from
   `total_cards`/`matching_cards` (embed limit is 10), so "use server totals,
   not `cards.length`" is actually red-testable.
2. Implement in `ColumnHeader`: `count = filterActive ? column.matching_cards :
   column.total_cards`; omit the badge when `count === 0`; format with
   `Intl.NumberFormat` (e.g. `1,234`); name stays in the existing `flex-1
   truncate` button; badge is `shrink-0 tabular-nums`, renders the number in an
   `aria-hidden` span with the accessible label in a separate `sr-only` span
   (no separator dot). DOM order: grip → name → count → menu. Add a Storybook story per
   state and run `npm run test-storybook`.
3. **Under active filters with `matching_cards === 0`**, the visible badge is
   omitted (locked rule) but render sr-only text `0 matching cards` so "no
   matches" is distinguishable from an empty/unfiltered column.

### T055b — reorder core

4. Add `useReorderColumn` tests first:
   - sends exactly `{position}` and never spreads the column object
   - optimistically reorders the cached `Column[]` at the **captured** active
     key only
   - invalidates only `['columns', boardId]` and `['board', boardId]`
   - restores the exact drag-start array and shows
     `showError('Failed to reorder columns', err instanceof Error ? err.message
     : 'Something went wrong')` on failure
   - skips the rollback when the session epoch changed
   - serializes synchronous double-submits via `submittingRef` (second call
     ignored/queued, not interleaved)
   Then implement a standalone `useMutation` in `use-columns.ts` taking
   `{boardId, activeKey}` and exposing `mutateAsync({id, position, optimistic,
   sessionEpoch})`. Do **not** reuse `useUpdateColumn()` — it globally
   invalidates `['columns']` and omits `['board', boardId]` (`use-columns.ts:71-81`).
5. Extract `NO_SORTING_PLUGINS` into a shared module and use it in `Column`'s
   `useSortable` (`id: 'column-order-${id}'`, `index`, `type: 'column'`,
   `accept: 'column'`, `data: {columnId}`, `plugins: NO_SORTING_PLUGINS`,
   `transition: prefersReducedMotion ? null : {duration: 250, easing:
   'cubic-bezier(0.25, 1, 0.5, 1)'}`). Attach `ref` to the root and `handleRef`
   to the grip button; `touch-none` on the grip only; hide the grip when
   `columns.length === 1`.
6. In `board-view.tsx`, pass `index` in **both** the mobile and desktop maps
   (or extract `BoardColumns` and use it from both). `AddColumnButton` stays
   outside the sortable items and is treated as a cancel/no-op target (assert
   zero PATCH).
7. Add captured state in `DragDropContext`, set **synchronously** in
   `handleDragStart` and cleared after settle:
   - `activeKeyRef.current = columnQueryKey(boardId, filters)` (already done)
   - `columnOrderRef.current = getColumns()?.map(c => c.id).join(',')`
   - `activeColumnRef.current = {id, name, count, fromIndex}` (count =
     `filterActive ? matching_cards : total_cards`)
   - `columnSubmittingRef.current = false`
   Instantiate `const reorderColumn = useReorderColumn({boardId, activeKey:
   activeKeyRef.current})` at the component top; call
   `reorderColumn.mutateAsync(...)` from `onDragEnd`. **Never call a hook
   inside an event handler.**
8. Branch ordering in every handler (first statement, before `activeData?.card`
   guards and before the `lastTargetRef` fallback):
   - `handleDragStart`: set column refs; do not set `activeCard`/`dragSource`.
   - `handleDragOver` and `ColumnCardList`'s `useDragDropMonitor`: for columns,
     snapshot `target.data`/`target.id` synchronously before the rAF,
     `event.preventDefault()`, clear the card drop highlight, and write the
     rAF-batched reordered `Column[]` to the captured key via `setQueryData`.
     For cards, keep the existing path byte-for-byte.
   - `handleDragEnd`: (1) clear highlight + cancel pending rAF; (2) handle
     `event.canceled` first for both types — invalidate board, clear overlay
     state, restore drag-start order, return; (3) if `source.type === 'column'`,
     handle `target == null` as cancel, derive `from`/`to` from the stable
     `data.columnId` against the cached array (not the live sortable index),
     detect no-op by comparing the id sequence to `columnOrderRef`, skip the
     PATCH on no-op, and `await reorderColumn.mutateAsync`; (4) otherwise keep
     the existing card path byte-for-byte.
   Note: `DragEndEvent.canceled` alone is insufficient — a no-target drop may
   arrive as `target == null, canceled === false`, which the current fallback
   would silently treat as no-op.
9. Add tests: column reorder posts one PATCH with final `position`; no-op posts
   none; cancel/null-target posts none and restores drag-start order; a mid-drag
   filter change does not retarget the gesture; card handlers ignore column
   drags; exactly one node per `[data-column-id]` after settle (no ghosts).

### T055c — UX, keyboard, touch, E2E

10. **Keyboard column reorder (concrete design).** `KeyboardSensor` still owns
    Space/Enter start and Escape cancel; arrows are disabled globally and
    handled in `KeyboardSortController`. Add a `source.type === 'column'` branch
    that: reads the cached columns from `activeKeyRef.current`; on ArrowLeft /
    ArrowRight clamps `to` to `[0, N-1]` and `arrayMove`s the cached array;
    ignores ArrowUp/ArrowDown; announces `Column ${name} moved to position
    ${to+1} of ${N}` through the existing polite `dnd-keyboard-status` region
    (with the zero-width-space nonce trick already used for re-announcements);
    restores focus to the grip after drop/cancel via a native capture `focusout`
    guard mirroring `card-draggable.tsx:73-87`. Guard **all** card-field access
    behind `source.type === 'card'` (`data.card`, `data.cardId`,
    `data.card.column_id`, `data.sourceColumnId`) so a column drag can never
    hit `columnIndex === -1` and silently return. Tests: keyboard reorder posts
    one PATCH with final `position`; Escape posts none and restores the order.
    Touch long-press uses the existing `PointerActivationConstraints.Delay({
    value: 750, tolerance: 8 })`; add an emulated-touch E2E or record it as
    manual-only, consistent with T054.
11. **Overlay.** Extend the single existing `<DragOverlay
    dropAnimation={dropAnimation}>` in `drag-drop-context.tsx`; render a compact
    column preview (`data-testid="column-drag-preview"`, name + authoritative
    count, same matching/total semantics as the header) for column drags and
    the existing `CardPreview` otherwise. Keep default `Feedback`. Assert
    exactly one visible overlay node during a column drag and none after drop.
    Reduced motion: keep the ~1ms `dropAnimation` so teardown is identical;
    set the column sortable `transition` to `null`.
12. **E2E** (`column-reorder.spec.ts`): register/login a distinct throwaway
    user (`e2e-column-reorder@test.local`, 409-tolerant), via `page.request`
    POST a board, POST three columns `Alpha`/`Beta`/`Gamma` (`{}` bodies →
    positions 0,1,2) and one card into `Alpha`. Grip selector
    `getByTestId('column-drag-handle')`; drag Alpha past Gamma's centre with
    `mouse.down() → mouse.move(+5,+5,{steps:5}) → mouse.move(target,{steps:20})
    → mouse.up()`. Never use `waitForTimeout()`. Assert:
    - `[data-column-id]` order is Beta, Gamma, Alpha;
    - a **second API call before reload** (`GET
      /api/v1/boards/{boardId}/columns`) returns ids in that same order;
    - after reload the DOM and the GET still match, and each returned
      `position` equals that column's index in the returned array. (Asserting
      only `position === 0..N-1` is vacuous — `position` is computed from
      sort-key order and holds before any reorder.)
    - no-op drop and Escape cancel: zero `PATCH /api/v1/columns/:id` requests
      via request tracking;
    - failed PATCH via `page.route` interception: DOM + cache rollback and
      error toast;
    - filtered count and single-column grip hidden cases;
    - no duplicate `[data-column-id]` nodes after settle.
13. Append lessons to `docs/lessons/frontend.md` and fill in `## Lessons` below.

## Concurrency and consistency

- Capture at drag start: `activeKey`, `filterActive`, `initialColumnsRef`,
  `columnOrderRef`, `fromIndex`, `activeColumn`. Read the current cache via
  `getQueryClient().getQueryData` in handlers, never a closed-over stale
  `columns` prop; never refresh the captured key from current filters mid-drag.
- Serialize reorders with a **synchronous** `submittingRef`; ignore or queue a
  second drag until the first settles. Without this, an interleaved failed PATCH
  can roll back the cache to a state older than a successful second reorder.
- Never mutate `total_cards` / `matching_cards` in a reorder. Counts change only
  through their own server-driven queries.
- Multi-user concurrent reorder is last-write-wins; the on-settle refetch is
  authoritative. A concurrent delete that makes `position` out of range is
  accepted via the server clamp and converges on refetch — do not show an error
  toast for that case.
- On session change (epoch guard), skip the concrete rollback.
- `invalidateQueries` failures are not retried by the hook: keep the last-good
  cache, rely on the existing board error state, and do not emit a second toast.
- Toast contract: success → no toast; no-op/cancel → no PATCH and no toast;
  failure → exactly one `showError('Failed to reorder columns', ...)`.

## Accessibility

- Grip is a real `<button>` with `aria-label="Reorder ${column.name} column"`,
  `data-testid="column-drag-handle"`, `title="Drag to reorder column"`, and a
  visible focus ring. Modern dnd-kit applies `aria-roledescription` /
  `tabIndex` to the activator; assert these from a real provider render.
- Count badge: `<span data-testid="column-card-count"
  className="shrink-0 tabular-nums"><span aria-hidden="true">{count}</span><span
  className="sr-only">{count} {filterActive ? 'matching cards' : 'cards'}</span>
  </span>`. Do **not** put `aria-label`
  on the name button — it would replace the column name for assistive tech.
- Announcements: pickup/move/drop of a column through the existing polite
  `dnd-keyboard-status` region; do not add a second live region.
- After drop or cancel, focus returns to the grip (native capture `focusout`
  guard). Add `expect(document.activeElement)` assertions in unit tests.
- Mobile grip hit area ≥48px (`min-h-[48px]` / `h-12 w-12`); `touch-none` scoped
  to the grip only so board scrolling still works.
- Reduced-motion users get `transition: null` on the column sortable and the
  ~1ms drop animation; assert the transition value in `column.test.tsx`.
- Copy is hard-coded English, matching the rest of the app; no i18n
  infrastructure is introduced in T055.

## Presentation details

- DOM order within the header: grip → name → count → `⋯` menu.
- `Intl.NumberFormat` for counts ≥1000; truncate names at 255 chars with the
  badge still visible (`shrink-0`).
- Grip shows `cursor-grab` / `cursor-grabbing`; compact overlay preview uses
  the same authoritative count as the header.
- Horizontal auto-scroll at the board scroll-container edge is **out of scope
  for T055** (tracked separately); implementers must not silently add it.
- The existing hand-rolled header menus (`column-header.tsx:26-52,155-252`)
  remain manual for this increment (focus order changes are the only reason to
  revisit them). This is a recorded scope exception to `AGENTS.md`'s Radix
  menu convention, not an endorsement; migrating them is a separate task.

## Constraints

- Count semantics are locked: `matching_cards` when search/filters active,
  `total_cards` otherwise; omit entirely at `0` (sr-only text still present
  under filters). Use server totals, not `cards.length` (embed limit is 10).
- Column reorder uses a **dedicated grip handle** (`handleRef`), not the whole
  header; rename and `⋯` menu must remain plain click targets. Hide the grip
  when there is only one column; `touch-none` on the grip only.
- Keep `type`/`accept` collision separation and the default detector; card DnD
  under filters (T053) must not regress.
- React Query conventions: capture state at drag start; optimistic update on
  the captured key; targeted invalidation only; no dual cache; no hook calls in
  event handlers; exactly one PATCH per drag.
- Column reordering is allowed while search/filters are active (it does not
  affect card sort/move-all guards described in T050/T053).
- No backend/API/schema/migration/DB changes; reuse `updateColumn` and send
  **exactly** `{position}`.
- E2E setup via API, persistence verified via a second API call before *and*
  after reload, no `waitForTimeout()`; keep existing selectors stable.
- No new error boundary (reuse the existing board error state), no telemetry
  event, and no user-facing docs changes required.

## Validation gates

All scripts exist in `frontend/package.json`. Run in order, after the
prerequisite `npm ci` check above:

```bash
npm run test
npm run test-storybook
npm run lint
npm run build          # includes tsc -b
npm run budget         # baseline 295,377 B gzip vs 310,000 B cap (T054:139) — record before/after
npm run test:e2e       # MySQL 8.4 tmpfs container, pinned E2E_DATABASE_URL
npm run test:e2e       # MariaDB 11.4 tmpfs container, pinned E2E_DATABASE_URL
npm run test:e2e       # full regression incl. drag-drop / board-search-filter specs
```

`npm run test:e2e` wraps `scripts/e2e-local.sh`, which uses the configured
database's throwaway `kanpad_e2e` schema — it does **not** itself create a
tmpfs container, and the script is MySQL-oriented. For the MariaDB run, use the
CI `docker-e2e` job or start a tmpfs-backed MariaDB 11.4 container manually and
point `E2E_DATABASE_URL` at it, per `AGENTS.md`'s DB-persistence rule.

## Acceptance Criteria

**T055a**
- [x] Column header shows `Name N` with the authoritative count (no separator dot); no visible count at `0`; filtered view shows the matching count with sr-only "matching cards" text.
- [x] The name button's accessible name remains the column name, and a 255-char name still truncates with the badge visible.
- [x] Rename/inline edit and the `⋯` menu (sort cards, move all cards, delete) still work normally from the header.

**T055b**
- [x] Dragging the grip reorders columns horizontally with cache-driven shifting and no ghost nodes; dropping on the add-column button or outside the list cancels.
- [x] A no-op drop makes no PATCH; a failed PATCH rolls back the optimistic order and shows exactly one error toast.
- [x] Card drag/reorder/cross-column move and T053 filtered-anchor behavior are unchanged (handlers branch on `source.type` first).
- [x] Exactly one PATCH is issued per committed drag; none from `onDragOver`.

**T055c**
- [x] Drop persists: `GET /api/v1/boards/{boardId}/columns` reflects the new **id order** (and each `position` equals its index) before and after reload — E2E verifies DB state, not just DOM.
- [x] Keyboard drag (Space/Enter on grip, Left/Right arrows, Escape) works with announcements and focus return; touch long-press uses the configured 750ms/8px activation constraint (manual verification only, no emulated-touch spec); reduced-motion users get no animated transition.
- [x] Unit tests, lint, typecheck/build, Storybook tests, E2E (new spec + existing drag specs on MySQL and MariaDB), and bundle budget pass; lessons appended to `docs/lessons/frontend.md` and `## Lessons` below. **Known pre-existing failure:** the T053 case in `board-search-filter.spec.ts` also fails on the unmodified baseline; all other specs pass when rerun in isolation.

## Notes

Product decisions confirmed with the user (2026-11-28):

1. Header count uses `matching_cards` under active filters/search, `total_cards`
   otherwise; hidden at zero (`Pending 2`).
2. Drag affordance is a dedicated `GripVertical` handle, not the whole header
   (NN/g, Zendesk Garden, Chrome pointer-drag guidance). UX flow: grip
   discoverability, compact overlay preview, siblings shift to open the gap,
   immediate optimistic reorder reconciled by `PATCH position`, no-op skip,
   failure rollback, keyboard/touch alternatives.

Review decisions (2026-11-29, incorporated above): the draft's
`Feedback.configure({feedback:'none'})` instruction was removed (T054 proved it
hides the overlay); column shifting is cache-driven with the shared empty
plugins array (no `OptimisticSortingPlugin`); keyboard column reorder now has
a concrete controller branch; captured column state and a `submittingRef` are
defined; `useReorderColumn` is instantiated at component top, not in the event
handler; the E2E persistence assertion checks id order, not just the computed
`position`; and the task is split into three increments within this file.
The security review found no blocking impact: ownership checks on
`PATCH /columns/{id}`, server-side `position` validation/clamp, board-scoped
counts, React escaping, and the existing CSRF layer all hold.

Post-implementation tweak (2026-11-30): the separator dot before the header
count was removed and the badge styling adjusted in `column-header.tsx`;
tests and this spec were updated to expect `Name N` instead of `Name · N`.

Risks addressed below or explicitly deferred: id-namespace collision with card
droppables (`column-${id}`) — resolved by `column-order-${id}`; collision
overlap between nested card sortables and column sortables — resolved by
`type`/`accept` separation and keeping the default detector; memoized
`Column`/`ColumnHeader` prop identity — pass stable `data`/`index` and avoid
inline object literals in the sortable data; virtualized card rows unmounting
during a column drag — no plugin DOM moves, so rows stay mounted; horizontal
auto-scroll — explicitly out of scope for T055.

## Lessons (dated, tagged)

### 2026-11-29 — implementation (tags: frontend, dnd, react-query, a11y, e2e)

- Column sortables must share the empty `plugins` array and `preventDefault()`
  on every `dragOver`, or a settle refetch leaves duplicate `[data-column-id]`
  wrappers (same failure mode T054 fixed for cards).
- After a live cache reorder dnd-kit can report the source column as the
  `dragEnd` target. Snapshot the last non-source column target in `onDragOver`
  and fall back to it; otherwise no PATCH is sent even though the DOM moved.
- Resolve the final `position` against the **drag-start id sequence**, not the
  target's current cache index — that index shifts during the live reorder.
- The captured key is passed per mutation (`mutateAsync({activeKey})`); reading
  a ref's `.current` during render trips `react-hooks/refs`, and hooks cannot be
  called inside `onDragEnd`.
- The count lives in an `sr-only` span (never `aria-label` on the rename
  button); under filters with zero matches it stays as `0 matching cards`.
- New leading grip buttons break positional E2E selectors; use accessible
  names. New boards ship three default columns — API fixtures must delete them
  first. Error toasts last 3s, so assert them before long polling.
- Validation: unit 919 passed, Storybook 59 passed, lint clean (one pre-existing
  virtualizer warning), build OK, budget 297,120 B gzip / 310,000 B cap; new
  E2E passes on tmpfs MySQL 8.4 and MariaDB 11.4. The T053 case in
  `board-search-filter.spec.ts` also fails on the unmodified baseline.

- Review follow-ups fixed: round-trip drags (out-and-back) compare the final
  id sequence to the drag-start sequence before committing; `columnSubmittingRef`
  is no longer reset at drag start; failure rollback is guarded by the session
  epoch; keyboard drops derive `position` from the cached index because arrows
  emit no `dragOver`; AddColumnButton / outside drops cancel explicitly; the
  keyboard focus guard checks `handle.contains(event.target)`.
- Count formatting/semantics now live in a shared `column-count.ts` module.
- E2E waits for the PATCH **response** before asserting DB state — the DOM
  reorders optimistically before the write settles.
- Cancel paths also cancel the pending rAF write; otherwise a delayed frame can
  replay a cancelled reorder after rollback. Per-gesture sequence/epoch are
  snapshotted into locals so an overlapping drag cannot change them mid-flight.

Full details in `docs/lessons/frontend.md`.
