# T054: upgrade from dnd-kit/core to dnd-kit/react

## Goal

Migrate the frontend drag-and-drop stack from the legacy packages
(`@dnd-kit/core` 6.x, `@dnd-kit/sortable` 10.x, `@dnd-kit/utilities` 3.x) to the
modern `@dnd-kit/react` 0.5.x family, **without changing user-visible behavior**.
Card drag/reorder, cross-column moves, anchor-based DnD under active
search/filters (T053), virtualization pinning, keyboard/touch support, and the
existing E2E selectors must all keep working. This task is a prerequisite for
T055 (column header count + drag-to-move columns); do not add those features
here.

## Depends On

- T053 (preserve anchor-based card DnD and filtered query-key semantics locked there)
- T021, T047 (preserve virtualized list + render-budget behavior)
- T050, T051 (preserve filtered query keys and E2E coverage)

## Phase:

1

## Critical:

No (no release blocker by itself, but T055 is blocked until this lands)

## Spec References

- `AGENTS.md` (frontend conventions, TDD, lessons location)
- `frontend/CONVENTIONS.md` (targeted React Query invalidation; capture `dragSource` state at drag start; no `waitForTimeout`)
- `specs/tasks/T053-anchor-based-card-dn-d-under-active-board-searchfilters.md`
- `specs/tasks/T021-board-render-perf-virtualization-drag-over-throttle.md`
- `specs/tasks/T047-fe-perf-issues-dnd-scroll-perf.md`
- `specs/tasks/T050-frontend-board-infinite-scroll-and-server-driven-filters.md`
- `frontend/src/features/cards/{drag-drop-context.tsx,card-draggable.tsx,card.tsx,use-cards.ts,use-cards.test.ts,drag-over-cache.ts,drop-resolver.ts,drag-disabled-context.ts}`
- `frontend/src/features/columns/{column-card-list.tsx,column-droppable.tsx,column.tsx}`
- `frontend/src/features/boards/board-view/{board-view.tsx,render-budget.test.tsx}`
- `frontend/e2e/{drag-drop.spec.ts,perf-drag.spec.ts,board-pagination.spec.ts,column-add-card-placement.spec.ts,board-search-filter.spec.ts}`
- `frontend/package.json`, `frontend/package-lock.json`
- Research: Context7 `/clauderic/dnd-kit` — migration guide, sensors, collision detection, feedback, sortable state management, MultipleLists and virtualized sortable stories
- npm registry: `@dnd-kit/react` / `@dnd-kit/dom` / `@dnd-kit/collision` / `@dnd-kit/helpers` stable `0.5.3` (React 18/19 peer support; pre-1.0)

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/package.json`, `frontend/package-lock.json` | Remove `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`; add `@dnd-kit/react`, `@dnd-kit/helpers`, plus direct `@dnd-kit/dom`, `@dnd-kit/collision`, `@dnd-kit/abstract` (direct imports for sensors, Feedback, `CollisionPriority`, `closestCenter`, types). Pin `^0.5.3`. |
| `frontend/src/features/cards/card-draggable.tsx` | `useSortable` from `@dnd-kit/react/sortable`: `ref`, `isDragging`, `data: DragData`, `type: 'card'`, `group: columnId`, `disabled`. Delete `CSS.Transform`/manual transform/transition; keep shadows and opacity via `isDragging`; reduced motion via `transition: null`. Simplify render-prop to `{isDragging}` (only `card.tsx` consumes it). |
| `frontend/src/features/cards/card.tsx` | No behavior change expected; verify card panel Enter/Space and keyboard DnD activation still coexist. |
| `frontend/src/features/columns/column-card-list.tsx` | Replace `useDndMonitor` with `useDragDropMonitor({onDragStart, onDragEnd})` (no `onDragCancel`; use `event.canceled`); remove `SortableContext`; keep virtualizer `getItemKey`, `rangeExtractor`, dragged-row pin, `data-card-count`, testids. |
| `frontend/src/features/columns/column-droppable.tsx` | Modern `useDroppable` (`ref`, `isDropTarget`), `data: {columnId}`, `type: 'column'`, `accept: 'card'`, `collisionPriority: CollisionPriority.Low`; keep outline and testids. |
| `frontend/src/features/cards/drag-drop-context.tsx` | `DndContext` → `DragDropProvider`; sensors via `sensors` prop; handlers read `event.operation.{source,target}` and `event.canceled`; keep rAF-batched `onDragOver`, `resolveCardDrop`, `moveCardToColumn`, `anchorMove.mutateAsync`, `activeKeyRef`, and `dragSource` captured at drag start; `DragOverlay` render-prop + `dropAnimation`. |
| `frontend/src/features/cards/drag-disabled-context.ts` | Unchanged; continue feeding `disabled` into modern hooks. |
| Tests: `card-draggable.test.tsx`, `drag-feedback.test.tsx`, `column-card-list.test.tsx`, `column-card-list-pin.test.tsx`, `drag-drop-context.test.tsx`, `render-budget.test.tsx` | Update `vi.mock` module paths and mocked shapes (`ref`, `isDragging`, `handleRef`, `isDropTarget`, `operation`, `canceled`). |
| `docs/lessons/frontend.md` | Append dated, tagged lessons learned from the migration. |

## Implementation Steps

1. **Tests first (TDD):** update the six unit-test mocks to the modern module paths and event shapes so they fail against the current implementation. Keep pure-logic tests (`drag-over-cache.test.ts`, `drop-resolver.test.ts`, `card-drag.test.tsx`) untouched — they are the behavior oracle.
2. **Dependencies:** swap packages in `package.json`, run `npm install`, commit the lockfile update. Verify no legacy import remains (`rg '@dnd-kit/(core|sortable|utilities)' frontend/src frontend/e2e`).
3. **Provider + sensors:** in `drag-drop-context.tsx` replace `DndContext` with `DragDropProvider`. Configure `sensors={(defaults) => [...]}` with the modern `PointerSensor` from `@dnd-kit/dom`: mouse `PointerActivationConstraints.Distance({value: 5})`, touch `Delay({value: 750, tolerance: 8})`; keep `KeyboardSensor` (modern `SortableKeyboardPlugin` replaces `sortableKeyboardCoordinates`). Avoid the React 19 dep-array-size warning by keeping the sensor list stable.
4. **Card draggable:** migrate `card-draggable.tsx` to the new `useSortable`; remove `CSS.Transform.toString(transform)` and `style.transition` (modern handles transforms automatically). Preserve `isDragging` shadow/scale/opacity and `prefersReducedMotion` via `transition: null`.
5. **Virtualized card list:** swap `useDndMonitor` → `useDragDropMonitor`; remove `SortableContext` but keep the virtualizer's `getItemKey`/`rangeExtractor` and pinned dragged row. Confirm mounted-window rows still register as sortable droppables.
6. **Column drop target:** migrate `column-droppable.tsx` to `useDroppable`; map `isOver` → `isDropTarget`; set `type`/`accept`/`collisionPriority` so card drops and future column sorting cannot collide.
7. **Drag lifecycle:** rewrite `handleDragStart/Over/End` for `(event, manager)` and `event.operation`. Keep card data on `source.data`; keep `dragSource` from `handleDragStart` (do not re-read the cache in `handleDragEnd`); keep rAF-batched drag-over, blocked announcements, and `activeKeyRef`. Map `onDragCancel` → `onDragEnd` with `event.canceled`.
8. **Overlay:** replace `createPortal` + legacy `DragOverlay` with the modern render-prop `DragOverlay` (one per provider). Use `Feedback.configure({feedback: 'none'})` on draggables rendered through the overlay; set `dropAnimation` from `usePrefersReducedMotion` (`null` for reduced motion).
9. **Verification:** `npm run test` → `npm run lint` → `npm run build` (tsc) → targeted E2E (`drag-drop`, `perf-drag`, `board-pagination`, `column-add-card-placement`, `board-search-filter`) → `npm run budget` → manual visual pass (overlay, placeholder/gap, horizontal scroll, touch and keyboard drags).
10. **Close out:** append migration lessons (API gotchas, sensor parity, virtualized-list behavior) to `docs/lessons/frontend.md`.

## Constraints

- Behavior-preserving: no new UX, no changes to move payloads (`before_card_id`/`after_card_id`/`column_id`/`position`), resolver logic, or cache keys.
- `@dnd-kit/react` `0.5.x` is pre-1.0 — pin with `^0.5.3` and do not mix with legacy packages.
- Preserve React Query conventions: targeted invalidation `['columns', boardId]`, captured `dragSource` state, canonical active key from `activeKeyRef`; no dual DnD cache.
- Preserve A11Y: `KeyboardSensor` must remain enabled, card panel Enter/Space behavior must not regress, reduced-motion respected, polite live-region blocked feedback unchanged.
- Preserve performance: rAF-batched drag-over, memoized `CardFace`, virtualizer pinned row, render-budget testids.
- E2E: API-based setup, no `waitForTimeout()`, selectors unchanged so existing specs remain valid.
- No backend, schema, migration, or DB changes.

## Acceptance Criteria

- [ ] `package.json`/lockfile contain only modern dnd-kit packages; no source or test imports legacy `@dnd-kit/core`, `@dnd-kit/sortable`, or `@dnd-kit/utilities`.
- [ ] `npm run test`, `npm run lint`, `npm run build`, `npm run budget` all pass.
- [ ] Card same-column reorder and cross-column move work by mouse with the same 5px mouse activation distance; touch long-press (750ms, 8px tolerance) still works.
- [ ] Keyboard DnD still works (Space/Enter to start, arrows to move, Escape to cancel) without breaking card-detail panel opening.
- [ ] Virtualized columns keep the dragged row mounted/pinned during drags; load-more and card counts unaffected.
- [ ] Card DnD under active search/filters still follows T053 anchor semantics (allowed visible-anchor moves, blocked ambiguous drops with toast + polite `dnd-blocked-status`, no mutation when blocked).
- [ ] DragOverlay shows the same card preview and respects reduced motion; no duplicate/orphaned dragged element.
- [ ] Existing E2E specs (`drag-drop`, `perf-drag`, `board-pagination`, `column-add-card-placement`, `board-search-filter`) pass unchanged.
- [ ] Lessons appended to `docs/lessons/frontend.md`.

## Notes

Research-backed API mapping used for this plan (Context7 `/clauderic/dnd-kit`, npm registry, 2026-11-28):

| Legacy | Modern |
|---|---|
| `DndContext`, handlers `{active, over}` | `DragDropProvider`, `(event, manager)` with `event.operation.{source,target}`, `event.canceled` replaces `onDragCancel` |
| `MouseSensor` + `TouchSensor` + `useSensors` | Single `PointerSensor.configure({activationConstraints})` from `@dnd-kit/dom`; `KeyboardSensor` kept |
| `SortableContext`, `verticalListSortingStrategy`, `sortableKeyboardCoordinates` | Removed; `useSortable({id, index, group})` + automatic sorting/keyboard plugin |
| `setNodeRef`, `transform`, `transition`, `CSS.Transform` | `sortable.ref`, `sortable.isDragging`; transforms/transitions applied automatically |
| `useDroppable` `isOver` | `isDropTarget`, `ref`; `type`/`accept`/`collisionPriority` |
| `useDndMonitor` | `useDragDropMonitor` (no `onDragCancel`) |
| `DragOverlay` + `createPortal`, `defaultDropAnimationSideEffects` | Render-prop `DragOverlay`, `dropAnimation={{duration, easing}}` / `null`, `Feedback.configure({feedback:'none'})` |
| Global `collisionDetection` | Per-target `collisionDetector` (`closestCenter` from `@dnd-kit/collision`) |
| `arrayMove` from legacy sortable | `arrayMove` / `move` from `@dnd-kit/helpers` |

Risks to watch: modern optimistic sorting could double-apply with manual cache
writes; per-target collision detection changes which `over` target wins;
virtualized rows unmount mid-drag; keyboard activation conflict with the card
face's own Enter/Space handler.

(filled in during/after implementation)
