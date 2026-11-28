# T055: column header: show count & drag to move

## Goal

In board view, show the number of cards in each column header (e.g.
`Pending · 2`, omitted when zero), and let a user reorder columns by dragging a
dedicated grip handle in the column header. Backend support already exists:
`PATCH /api/v1/columns/{id} {position}` clamps to `[0, N-1]` and rewrites one
sort key — no API/schema/migration changes are needed. This task is built on
the modern `@dnd-kit/react` stack from T054.

## Depends On

- T054 (modern `@dnd-kit/react` migration — do not implement T055 against legacy dnd-kit)
- T053 (anchor-based card DnD under search/filters must remain unchanged)
- T049, T050 (`total_cards` / `matching_cards` count semantics and filtered query keys)

## Phase:

1

## Critical:

No

## Spec References

- `AGENTS.md` (frontend conventions, TDD, E2E DB-persistence rule, lessons)
- `frontend/CONVENTIONS.md` (targeted React Query invalidation; capture state at interaction start; no `waitForTimeout`; API-based E2E setup)
- `specs/tasks/T054-upgrade-from-dnd-kitcore-to-dnd-kitreact.md`
- `specs/tasks/T053-anchor-based-card-dn-d-under-active-board-searchfilters.md`
- `frontend/src/features/columns/{column-header.tsx,column.tsx,column-droppable.tsx,use-columns.ts,use-columns.test.tsx,columns.api.ts}`
- `frontend/src/features/cards/{drag-drop-context.tsx,drag-drop-context.test.tsx,use-cards.ts}`
- `frontend/src/features/boards/board-view/board-view.tsx`
- `frontend/src/lib/api/schema.d.ts` (`ColumnResponse.total_cards`, `matching_cards`, `position`; `UpdateColumnInput.position`)
- `frontend/e2e/{columns.spec.ts,drag-drop.spec.ts,test-utils.ts,api-base.ts}`
- UX research (2026-11-28): NN/g drag-and-drop (grab handle, grabbed feedback, drop preview), Zendesk Garden (grip handle, simplified preview, empty placeholder), Chrome UI guidance (`touch-action` scoped to handle, keyboard alternative), dnd-kit MultipleLists/virtualized sortable stories.

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/src/features/columns/column-header.tsx` | Render `· N` count next to the name; add `GripVertical` drag handle wired to `handleRef` from `useSortable`; keep rename/menu buttons as ordinary click targets. |
| `frontend/src/features/columns/column-header.test.tsx` (new) | Count shown/hidden, filtered vs total count, accessible label, handle presence/aria. |
| `frontend/src/features/columns/column.tsx` | Call `useSortable` for the column root (`id: 'column-order-${id}'`, `index`, `type: 'column'`, `accept: 'column'`, `data: {columnId}`, `collisionDetector: closestCenter`, reduced-motion `transition`); pass handle props to `ColumnHeader`; hide handle when only one column. |
| `frontend/src/features/boards/board-view/board-view.tsx` | Pass column `index` (or extract shared `BoardColumns` component for mobile/desktop); no `SortableContext` in modern dnd-kit. |
| `frontend/src/features/columns/use-columns.ts` | Add `useReorderColumn`: reuses `updateColumn(id, {position})`, optimistic `setQueryData` on captured `columnQueryKey`, targeted invalidation `['columns', boardId]` + `['board', boardId]`, rollback + toast on failure. |
| `frontend/src/features/columns/use-columns.test.tsx` | Cover payload, optimistic reorder, invalidation, and failure rollback. |
| `frontend/src/features/cards/drag-drop-context.tsx` | Branch on `source.type === 'column'` in `onDragEnd`/`onDragOver`/monitor; render compact column preview in the `DragOverlay` render-prop; keep card path unchanged. |
| `frontend/src/features/cards/drag-drop-context.test.tsx` | Column reorder commit, no-op same index, cancel rollback, card handlers ignore column drags. |
| `frontend/e2e/column-reorder.spec.ts` (new) | API-based board/columns/cards setup; mouse-drag grip; assert DOM order **and** persisted column order/positions via GET after reload. |
| `docs/lessons/frontend.md` | Append dated, tagged implementation lessons. |

## Implementation Steps

1. **Count first (TDD):** add `column-header.test.tsx` asserting the count is
   `matching_cards` when `filterActive`, `total_cards` otherwise, hidden at
   `0`, rendered as `Name · N` with `tabular-nums`, decorative dot `aria-hidden`,
   and an accessible `aria-label="N cards"`. Then implement in `ColumnHeader`
   with a `shrink-0` badge so name truncation still works.
2. **Reorder hook (TDD):** add `useReorderColumn` tests then implementation.
   Use `updateColumn(id, {position})` from `columns.api.ts` (no new wire call);
   optimistically reorder the cached `Column[]` at the captured
   `columnQueryKey(boardId, filters)`, invalidate `['columns', boardId]` and
   `['board', boardId]` on settle, restore on failure with `showError`.
3. **Sortable column:** in `Column`, call `useSortable` from
   `@dnd-kit/react/sortable` with a distinct id namespace
   `column-order-${id}` (the card droppable already owns `column-${id}`),
   `index`, `type: 'column'`, `accept: 'column'`, `data: {columnId}`,
   `collisionDetector: closestCenter`, and reduced-motion-aware `transition`.
   Attach `ref` to the column root and `handleRef` to the grip button. No
   manual transform/CSS — modern dnd-kit handles horizontal shifting.
4. **Board view:** pass each column's `index`; keep the existing
   `DragDropProvider` wrapping both mobile and desktop column rows. Optionally
   extract the duplicated map into a shared `BoardColumns` component; keep
   `AddColumnButton` outside the sortable items.
5. **Drag lifecycle:** in `DragDropProvider.onDragEnd`, branch on
   `source.type === 'column'`: use `isSortable`/`isSortableOperation` to read
   source/target `index`, call `arrayMove(columns, from, to)` from
   `@dnd-kit/helpers`, derive the new `position` (= target index), skip the
   PATCH on a no-op, and call `useReorderColumn`. Keep the existing card path
   (`resolveCardDrop` + `anchorMove`) untouched; `event.canceled` invalidates
   the board.
6. **Collision separation:** give card sortables `type: 'card'`/`group: columnId`,
   the column droppable `accept: 'card'`, and column sortables `accept: 'column'`.
   No global `collisionDetection` override. In `ColumnCardList`'s
   `useDragDropMonitor`, only pin the active row when `source.type === 'card'`.
7. **Overlay:** use the single `DragOverlay` render-prop to show a compact
   column preview (name + count) for column drags and the existing
   `CardPreview` for card drags; keep `Feedback.configure({feedback: 'none'})`.
8. **Tests + E2E:** extend `drag-drop-context.test.tsx` and
   `use-columns.test.tsx`; add `column-reorder.spec.ts` with API-created data,
   `mouse.down`/`mouse.move(steps)`/`mouse.up` on the grip, DOM order assertion,
   and a persisted-order assertion via `GET /api/v1/boards/{boardId}/columns`
   after reload (DB-persistence rule). Never use `waitForTimeout()`.
9. **Validation:** `npm run test` → `npm run lint` → `npm run build` →
   `npm run test:e2e` (throwaway MySQL/MariaDB) → `npm run budget`; append
   lessons to `docs/lessons/frontend.md`.

## Constraints

- Count semantics are locked: `matching_cards` when search/filters active,
  `total_cards` otherwise; omit entirely at `0`. Use server totals, not
  `cards.length` (embed limit is 10).
- Column reorder uses a **dedicated grip handle** (`handleRef`), not the whole
  header; rename and `⋯` menu must remain plain click targets. Hide the grip
  when there is only one column; use `touch-none` on the grip only so board
  scrolling still works.
- Keep `type`/`accept` collision separation; modern dnd-kit has no global
  collision override needed here. Card DnD under filters (T053) must not
  regress.
- React Query conventions: capture source state at drag start; optimistic
  update on the captured key; targeted invalidation only; no dual cache.
- Column reordering is allowed while search/filters are active (it does not
  affect card sort/move-all guards described in T050/T053).
- No backend/API/schema/migration/DB changes; reuse `updateColumn`.
- E2E setup via API, persistence verified via a second API call, no
  `waitForTimeout()`; keep existing selectors stable.

## Acceptance Criteria

- [ ] Column header shows `Name · N` with the authoritative count; no count is rendered at `0`; filtered view shows the matching count.
- [ ] Dragging the grip reorders columns horizontally with visible shifting/snapshot feedback and a compact overlay preview; dropping outside the list cancels.
- [ ] Drop persists: `GET /api/v1/boards/{boardId}/columns` reflects the new order/positions after reload (E2E verifies DB state, not just DOM).
- [ ] A no-op drop makes no PATCH; a failed PATCH rolls back the optimistic order and shows an error toast.
- [ ] Rename/inline edit and the `⋯` menu (sort cards, move all cards, delete) still work normally from the header.
- [ ] Keyboard drag (Space/Enter on grip, arrows, Escape) and touch long-press work; reduced-motion users get no animated transition.
- [ ] Card drag/reorder/cross-column move and T053 filtered-anchor behavior are unchanged.
- [ ] Unit tests, lint, typecheck/build, E2E (new spec + existing drag specs), and bundle budget pass; lessons appended to `docs/lessons/frontend.md`.

## Notes

Product decisions confirmed with the user (2026-11-28):

1. Header count uses `matching_cards` under active filters/search, `total_cards`
   otherwise; hidden at zero (`Pending · 2`).
2. Drag affordance is a dedicated `GripVertical` handle, not the whole header
   (NN/g, Zendesk Garden, Chrome pointer-drag guidance). UX flow: grip
   discoverability, compact overlay preview, siblings shift to open the gap,
   immediate optimistic reorder reconciled by `PATCH position`, no-op skip,
   failure rollback, keyboard/touch alternatives.

Risks: id-namespace collision with card droppables (`column-${id}`), collision
overlap between nested card sortables and column sortables, memoized
`Column`/`ColumnHeader` prop identity, virtualized card rows unmounting during
a column drag, and horizontal auto-scroll in the board scroll container.

(filled in during/after implementation)
