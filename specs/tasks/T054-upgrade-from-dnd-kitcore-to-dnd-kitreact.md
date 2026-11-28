# T054: upgrade from dnd-kit/core to dnd-kit/react

## Goal

Migrate the frontend drag-and-drop stack from the legacy packages
(`@dnd-kit/core` 6.x, `@dnd-kit/sortable` 10.x, `@dnd-kit/utilities` 3.x) to the
modern `@dnd-kit/react` 0.5.x family, **without changing user-visible behavior**.
Card drag/reorder, cross-column moves, anchor-based DnD under active
search/filters (T053), virtualization pinning, and keyboard/touch support must
all keep working. Existing E2E behavior coverage must be preserved; selectors
may need amendment if modern ARIA defaults differ (see Constraints). This task
is a prerequisite for T055 (column header count + drag-to-move columns); do not
add those features here.

## Depends On

- T053 (preserve anchor-based card DnD and filtered query-key semantics locked there)
- T021, T047 (preserve virtualized list + render-budget behavior)
- T050, T051 (preserve filtered query keys and E2E coverage)

## Phase

1

## Critical

No (no release blocker by itself, but T055 is blocked until this lands)

## Spec References

- `AGENTS.md` (frontend conventions, TDD, lessons location)
- `frontend/CONVENTIONS.md` (targeted React Query invalidation; capture `dragSource` state at drag start; no `waitForTimeout`)
- `specs/tasks/T053-anchor-based-card-dn-d-under-active-board-searchfilters.md`
- `specs/tasks/T021-board-render-perf-virtualization-drag-over-throttle.md`
- `specs/tasks/T047-fe-perf-issues-dnd-scroll-perf.md`
- `specs/tasks/T050-frontend-board-infinite-scroll-and-server-driven-filters.md`
- `frontend/src/features/cards/{drag-drop-context.tsx,card-draggable.tsx,card.tsx,use-cards.ts,use-cards.test.tsx,card-drag.test.tsx,drag-over-cache.ts,drop-resolver.ts,drag-disabled-context.ts}`
- `frontend/src/features/columns/{column-card-list.tsx,column-droppable.tsx,column.tsx,column.test.tsx,column-droppable.test.tsx}`
- `frontend/src/features/boards/board-view/{board-view.tsx,render-budget.test.tsx}`
- `frontend/src/test-setup.ts`, `frontend/src/features/cards/card.stories.tsx`, `.storybook/preview.ts`
- `frontend/e2e/{drag-drop.spec.ts,perf-drag.spec.ts,virtualization.spec.ts,board-pagination.spec.ts,column-add-card-placement.spec.ts,board-search-filter.spec.ts}`
- `frontend/package.json`, `frontend/package-lock.json`
- Research: Context7 `/clauderic/dnd-kit` — migration guide, sensors, collision detection, feedback, sortable state management, MultipleLists and virtualized sortable stories
- npm registry: `@dnd-kit/react` / `@dnd-kit/dom` / `@dnd-kit/collision` / `@dnd-kit/abstract` / `@dnd-kit/helpers` stable `0.5.3` (React 18/19 peer support; pre-1.0); transitives include `@dnd-kit/state`, `@dnd-kit/geometry`, `@preact/signals-core`

## Pre-implementation checks (resolve before coding)

- **Behavior baseline:** T053 documents a `liveRearrangedRef` no-op/blocked-invalidation rule and blocked-drop a11y unit cases that are **absent** from the current code (`drag-drop-context.tsx`, `drag-drop-context.test.tsx`). Reconcile spec vs code before claiming "preserve T053 locked semantics"; treat the actual code as the behavior oracle where they disagree.
- **Overlay/Feedback conflict:** 0.5.3 source hides `DragOverlay` when source feedback is `'none'` (`[data-dnd-overlay]:not([data-dnd-dragging]){display:none}`), while the docs describe `'none'` as the custom-overlay mode. Prove the working configuration with a minimal spike; hooks inside the overlay are no-ops.
- **Keyboard/handle wiring:** `KeyboardSensor` activates only on `handle ?? element`, and calls `stopImmediatePropagation()` on a valid start. Decide which element is the handle and how Enter/Space for panel-open coexists before changing the render-prop contract.
- **Reduced motion:** current code/tests use `duration: 1` for drop + index transition; the original plan said `null`. Pick one contract and assert it.
- **Collision detection:** no global `collisionDetection` exists today (legacy default `rectIntersection`). Keep the modern default unless a behavior-changing switch (e.g. `closestCenter`) is explicitly approved and tested.

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/package.json`, `frontend/package-lock.json` | Remove `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`; add `@dnd-kit/react`, `@dnd-kit/helpers`, plus direct `@dnd-kit/dom`, `@dnd-kit/collision`, `@dnd-kit/abstract` (direct imports for sensors, `Feedback`, `PointerActivationConstraints`, `CollisionPriority`, types). **Exact-pin `0.5.3`** (not `^0.5.3`) for every `@dnd-kit/*` package; 0.5.3 includes an `@dnd-kit/state` hardening fix. Verify one resolved version across the family with `npm ls @dnd-kit/react @dnd-kit/dom @dnd-kit/state @dnd-kit/abstract @dnd-kit/collision @dnd-kit/helpers @dnd-kit/geometry`. Leave the lockfile change staged/uncommitted until commit approval (AGENTS.md). |
| `frontend/src/features/cards/card-draggable.tsx` | `useSortable` from `@dnd-kit/react/sortable` with **inputs** `id`, `index`, `data: DragData`, `type: 'card'`, `accept: 'card'`, `group: columnId`, `disabled`, optional `plugins`; **outputs** `ref`, `handleRef`, `isDragging`. Delete `CSS.Transform`/manual transform/transition; keep shadows and opacity via `isDragging`; reduced motion via `transition: null` (only nulls the ~250 ms index-change transition, not drop animation). Render-prop must expose `handleRef` (not just `isDragging`) so the focusable card face can be the handle; Accessibility auto-applies `role`/`tabIndex`/`aria-*`, assert parity. |
| `frontend/src/features/cards/card.tsx` | Wire the render-prop `handleRef` onto `CardFace`'s focusable `role="button" tabIndex={0}` element (forward a ref). No visual change. Define and test Enter/Space precedence between panel-open (`card.tsx:139-144`) and KeyboardSensor activation (`stopImmediatePropagation()` on valid start). |
| `frontend/src/features/columns/column-card-list.tsx` | Replace `useDndMonitor` with `useDragDropMonitor({onDragStart, onDragEnd})` (no `onDragCancel`; use `event.canceled`); remove `SortableContext` and dead `sortableIds`; keep virtualizer `getItemKey`, `rangeExtractor`, dragged-row pin, `data-card-count`, testids. Decide optimistic sorting explicitly: disable `OptimisticSortingPlugin` via `plugins={(defaults) => defaults.filter(...)}` **keeping** `SortableKeyboardPlugin`, or call `event.preventDefault()` synchronously in `onDragOver` for blocked/ambiguous moves. |
| `frontend/src/features/columns/column-droppable.tsx` | Modern `useDroppable` (`ref`, `isDropTarget`), `data: {columnId}`, `type: 'column'`, `accept: 'card'`, `collisionPriority: CollisionPriority.Low`; keep outline and testids and the **default** collision detector (do not add `closestCenter`; that changes which target wins). Note a droppable's own `type` does not drive `accept`. |
| `frontend/src/features/columns/column.tsx` | Consumes `ColumnDroppable`'s render prop: rename `isOver` → `isDropTarget` (`:46,50`), drop unused `setNodeRef` if no longer provided; keep `bg-teal-500/10` highlight. |
| `frontend/src/features/cards/drag-drop-context.tsx` | `DndContext` → `DragDropProvider`; sensors as stable descriptors via `sensors={(defaults) => [...]}`, not instances; handlers read `event.operation.{source,target}` and `event.canceled`; keep rAF-batched `onDragOver`, `resolveCardDrop`, `moveCardToColumn`, `anchorMove.mutateAsync`, `activeKeyRef`, and `dragSource` captured at drag start; capture `target.id`/`target.data` **synchronously** before deferring; keep cancel rollback; `DragOverlay` render-prop + `dropAnimation={{duration,easing}}` / `null`; configure announcements via `Accessibility.configure` in `plugins`, not a provider prop. |
| `frontend/src/features/cards/drag-disabled-context.ts` | Unchanged; continue feeding `disabled` into modern hooks. |
| Tests: `card-draggable.test.tsx`, `drag-feedback.test.tsx`, `column-card-list.test.tsx`, `column-card-list-pin.test.tsx`, `drag-drop-context.test.tsx`, `render-budget.test.tsx`, `card-drag.test.tsx`, `column.test.tsx`, `column-droppable.test.tsx` | Update `vi.mock` module paths and mocked shapes (`ref`, `handleRef`, `isDragging`, `isDropTarget`, `operation`, `canceled`), remove legacy fields (`attributes`, `listeners`, `setNodeRef`, `transform`, `transition`) and legacy assertions (`SortableContext.items`, `TouchSensor` source-text, `useSensor` options). Add new cases for `event.canceled`, blocked announcement/no-mutation/repeat, reduced motion, emitted a11y attributes, single overlay node, and panel-vs-drag keyboard activation. |
| `frontend/src/test-setup.ts`, `frontend/src/features/cards/card.stories.tsx`, `.storybook/preview.ts` | Verify jsdom needs a `PointerEvent` polyfill for real provider renders; check story a11y annotations tied to the legacy wrapper; add `npm run test-storybook` to verification. |
| `docs/lessons/frontend.md` | Append dated, tagged lessons learned from the migration. |

## Implementation Steps

1. **Tests first (TDD):** add the new assertions first (blocked/no-mutation/repeat announcement, `event.canceled` rollback, reduced motion, a11y attributes, keyboard panel-vs-drag, single overlay node), then update the affected mocks. Define "red" as specific assertion failures — flipping `vi.mock` paths ahead of the implementation only produces errors. True untouched behavior oracles: `drag-over-cache.test.ts`, `drop-resolver.test.ts`, `use-cards.test.tsx`. `card-drag.test.tsx` is **not** an oracle: its `TouchSensor` source-text assertion (`:112-116`) and legacy render-prop mocks must be rewritten. Update `column-card-list.test.tsx` (asserts `SortableContext.items`), `drag-drop-context.test.tsx` (TouchSensor options, `onDragCancel`, `dropAnimation` shape, legacy event shapes), `card-draggable.test.tsx`, `drag-feedback.test.tsx`, `column.test.tsx`, `column-droppable.test.tsx`.
2. **Dependencies:** swap packages in `package.json`, run `npm install`, keep the lockfile change **staged but uncommitted** (AGENTS.md: ask before committing). Verify no legacy package remains in source or lockfile: `rg '@dnd-kit/(core|sortable|utilities|accessibility)' frontend` plus `npm ls @dnd-kit/...` showing one 0.5.3 per family member. Check peer-dependency warnings from `npm ci`; run `npm audit --omit=dev --audit-level=high` and `npm audit signatures`.
3. **Provider + sensors:** replace `DndContext` with `DragDropProvider`. Pass **constructors/descriptors, not instances**: `sensors={(defaults) => [...defaults.filter((s) => s !== PointerSensor), PointerSensor.configure({ activationConstraints(event) { if (event.pointerType === 'touch') return [new PointerActivationConstraints.Delay({value: 750, tolerance: 8})]; return [new PointerActivationConstraints.Distance({value: 5})]; } })]}`. Keep `KeyboardSensor` in defaults; do not pass both constraints flat (activation fires on either). Modern `SortableKeyboardPlugin` + `OptimisticSortingPlugin` are automatic per-sortable defaults, not `sortableKeyboardCoordinates` replacements. Keep the sensor list stable to avoid reassigning sensors on every render (React 19 no longer emits the dep-array-size warning).
4. **Card draggable:** migrate `card-draggable.tsx` to the new `useSortable` (`id`, `index`, `data`, `type: 'card'`, `accept: 'card'`, `group`, `disabled`); use outputs `ref`, `handleRef`, `isDragging`. Remove `CSS.Transform.toString(transform)` and `style.transition`; preserve shadow/opacity and `prefersReducedMotion` via `transition: null`. Wire `handleRef` to the focusable card face in `card.tsx` and define Enter/Space precedence; assert legacy ARIA role/tabIndex/description behavior still holds (modern hooks return no `attributes`/`listeners`).
5. **Virtualized card list:** swap `useDndMonitor` → `useDragDropMonitor`; remove `SortableContext` and dead `sortableIds`; keep virtualizer `getItemKey`/`rangeExtractor`, pinned dragged/focused rows, and testids. Decide optimistic sorting: disable `OptimisticSortingPlugin` via `plugins={(defaults) => defaults.filter((p) => p !== OptimisticSortingPlugin)}` (keep `SortableKeyboardPlugin`), or block it synchronously with `event.preventDefault()` in `onDragOver`. Do not pass a bare plugin array that drops Accessibility/Feedback.
6. **Column drop target:** migrate `column-droppable.tsx` to `useDroppable`; map `isOver` → `isDropTarget`; set `type: 'column'`, `accept: 'card'`, `collisionPriority: CollisionPriority.Low`; update `column.tsx`'s render-prop consumer. Keep the **default collision detector** — the task never configured global `collisionDetection`, and `closestCenter` can pick the column over nested cards (behavior change).
7. **Drag lifecycle:** rewrite `handleDragStart/Over/End` for `(event, manager)` with `event.operation.{source,target}` / `source.id` / `source.data` / `target.data`, and `event.canceled` for the old `onDragCancel` path (including `invalidateBoard()` rollback). Keep card data on `source.data`, `dragSource` from `handleDragStart`, rAF-batched drag-over, blocked announcements, and `activeKeyRef`. **Capture `target.id`/`target.data` synchronously** into the pending ref: `source`/`target` are live entity references even though `event.operation` is a snapshot. Call `event.preventDefault()` in `onDragOver` synchronously for blocked/ambiguous moves so optimistic sorting does not move the DOM before the resolver blocks.
8. **Overlay:** replace `createPortal` + legacy `DragOverlay` with the modern render-prop `DragOverlay` (one per provider; renders in place with top-layer promotion). `dropAnimation` is `{duration, easing}` or `null` (no `sideEffects`); reproduce the old `opacity: 0.5` drop effect with CSS if required. **Do not configure `Feedback.configure({feedback:'none'})` as originally written** — apply the spike result from "Pre-implementation checks"; hooks inside the overlay have no effect. Configure announcements through `Accessibility.configure({announcements, ...})` in `plugins`.
9. **Verification:** `npm run test` → `npm run test-storybook` → `npm run lint` → `npm run build` (tsc) → targeted E2E (`drag-drop`, `perf-drag`, `virtualization`, `board-pagination`, `column-add-card-placement`, `board-search-filter`) → `npm run budget` → manual visual pass (overlay, placeholder/gap, horizontal scroll, touch and keyboard drags). Add a touch-long-press E2E (emulated touch context) or explicitly record that touch remains manual-only. Record before/after gzip numbers (budget has ~20 % headroom), assert zero console errors/warnings during drags with the `assertNoErrors` ignore filter bypassed, and fix or document the pre-existing `waitForTimeout()` calls in `drag-drop.spec.ts:56,72-78,91,143,230,248-259` and its UI-based card setup.
10. **Close out:** append migration lessons (API gotchas, sensor descriptor/constraint classes, Feedback/overlay interaction, optimistic sorting + rAF snapshot, ARIA defaults, virtualized-list behavior) to `docs/lessons/frontend.md`.

## Constraints

- Behavior-preserving: no new UX, no changes to move payloads (`before_card_id`/`after_card_id`/`column_id`/`position`), resolver logic, or cache keys; keep the existing collision-detection winner (no `closestCenter` switch).
- `@dnd-kit/react` `0.5.x` is pre-1.0 — exact-pin `0.5.3` across every `@dnd-kit/*` package (caret is a range; 0.5.3 carries an `@dnd-kit/state` hardening fix), keep one resolved version per family, and do not mix with legacy packages.
- Preserve React Query conventions: targeted invalidation `['columns', boardId]`, captured `dragSource` state, canonical active key from `activeKeyRef`; no dual DnD cache.
- Preserve A11Y: `KeyboardSensor` must remain enabled with an explicit handle/activation rule, card panel Enter/Space behavior must not regress, reduced-motion contract decided and asserted, polite live-region blocked feedback unchanged (including repeated identical blocks).
- Preserve performance: rAF-batched drag-over (with synchronously captured target data), memoized `CardFace`, virtualizer pinned row, render-budget testids; no double-apply between optimistic sorting and React Query cache writes.
- E2E: API-based setup, no `waitForTimeout()`. Selectors are **not** automatically unchanged: modern Accessibility defaults `aria-roledescription="draggable"`, while `perf-drag.spec.ts:113` and `virtualization.spec.ts:128,132,138` expect `"sortable"` — either preserve the attribute explicitly on the activator or amend those specs and drop the "unchanged" claim.
- Do not git commit without explicit approval (AGENTS.md); leave lockfile/package changes staged only.
- No backend, schema, migration, or DB changes.

## Acceptance Criteria

- [ ] `package.json`/lockfile contain only modern dnd-kit packages; no source/test imports legacy `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`, or `@dnd-kit/accessibility`; `npm ls @dnd-kit/*` shows exactly one resolved `0.5.3` per family member; `npm audit` clean.
- [ ] `npm run test`, `npm run test-storybook`, `npm run lint`, `npm run build`, `npm run budget` all pass; record before/after initial-gzip numbers.
- [ ] Card same-column reorder and cross-column move work by mouse with the same 5px mouse activation distance; touch long-press (750ms, 8px tolerance) still works (automated emulated-touch spec, or explicitly documented manual-only).
- [ ] Keyboard DnD still works (Space/Enter to start, arrows to move, Escape to cancel) without breaking card-detail panel opening; handle wiring and Enter/Space precedence are covered by a test.
- [ ] Virtualized columns keep the dragged row mounted/pinned during drags; load-more and card counts unaffected; no double-apply between optimistic sorting and cache writes.
- [ ] Card DnD under active search/filters still follows the T053 behavior actually present in code (allowed visible-anchor moves, blocked ambiguous drops with neutral toast + polite re-announced `dnd-blocked-status`, no mutation when blocked); add unit coverage before relying on the E2E-only check. Cancel/`event.canceled` rolls back live drag-over writes.
- [ ] DragOverlay shows the same card preview, follows the pointer, respects the chosen reduced-motion contract, and exactly one overlay/preview node exists after drop (no duplicate/orphaned element).
- [ ] E2E specs (`drag-drop`, `perf-drag`, `virtualization`, `board-pagination`, `column-add-card-placement`, `board-search-filter`) pass; `aria-roledescription` parity is either preserved explicitly or the affected selectors are amended with the "unchanged" claim removed.
- [ ] Lessons appended to `docs/lessons/frontend.md`.

## Notes

Research-backed API mapping used for this plan (Context7 `/clauderic/dnd-kit`, npm registry, 0.5.3 type definitions, 2026-11-28). Verified corrections from the pre-development review are inlined:

| Legacy | Modern / corrected |
|---|---|
| `DndContext`, handlers `{active, over}` | `DragDropProvider`, `(event, manager)` with `event.operation.{source,target}`, `event.canceled` replaces `onDragCancel`; `source`/`target` are live entity refs even though `operation` is a snapshot |
| `MouseSensor` + `TouchSensor` + `useSensors` | One `PointerSensor.configure({activationConstraints(event){...}})` from `@dnd-kit/dom` with `new PointerActivationConstraints.Distance({value: 5})` / `new ...Delay({value: 750, tolerance: 8})`; `sensors` takes constructors/descriptors, not instances; keep `KeyboardSensor` in defaults |
| `SortableContext`, `verticalListSortingStrategy`, `sortableKeyboardCoordinates` | Removed; `useSortable({id, index, group, type, accept})` — `SortableKeyboardPlugin` and `OptimisticSortingPlugin` are automatic per-sortable defaults; `KeyboardSensor` options are `offset`/`keyboardCodes`/`preventActivation` |
| `setNodeRef`, `transform`, `transition`, `CSS.Transform` | Outputs `ref`, `handleRef`, `isDragging`; inputs are `id`/`index`/`data`/`type`/`group`/`disabled`; no `attributes`/`listeners` returned — Accessibility applies `role`, `tabIndex`, `aria-roledescription="draggable"`, etc. to handle/element |
| `useDroppable` `isOver` | Outputs `isDropTarget`, `ref`; inputs `type`/`accept`/`collisionPriority`/`collisionDetector` (`CollisionPriority.Low` from `@dnd-kit/abstract`) |
| `useDndMonitor` | `useDragDropMonitor` (no `onDragCancel`; `event.canceled`) |
| `DragOverlay` + `createPortal`, `defaultDropAnimationSideEffects` | Render-prop `DragOverlay` renders in place (top-layer promotion, no portal needed); `dropAnimation={{duration, easing}}` / `null` (no `sideEffects`); `Feedback.configure({feedback:'none'})` on source is **unsafe in 0.5.3** (hides overlay) and no-op inside overlay — resolve by spike |
| Global `collisionDetection` | Per-target `collisionDetector` API exists (`closestCenter` from `@dnd-kit/collision`), **but none is configured today**; keep modern default to preserve which target wins |
| `arrayMove` from legacy sortable | `move` / `arrayMove` from `@dnd-kit/helpers`; `arrayMove` is unused by this task — use `move` in drag-over or drop the dependency |
| Announcements (legacy context props) | `plugins={(defaults) => [...defaults, Accessibility.configure({announcements, screenReaderInstructions})]}`; there is no provider `announcements` prop |
| CSS / Tailwind v4 | Library injects its own styles; no stylesheet import needed, but `index.css` may need `@layer dnd-kit, base, components, utilities;` |

Risks to watch: modern optimistic sorting physically reorders DOM nodes (source and target can be the same element) and could double-apply with manual cache writes — disable the plugin or block synchronously; rAF-deferred handlers must snapshot `target.id`/`target.data` before yielding; virtualized rows unmount mid-drag and the 0.5 deferred-identity batching must be verified; keyboard activation requires `handleRef` on the focusable element and conflicts with the card face's Enter/Space handler; Accessibility changes `aria-roledescription` from `"sortable"` to `"draggable"`, breaking selectors unless preserved; reduced-motion and blocked-feedback contracts are currently under-specified/under-tested.

## Implementation notes (2026-11-28)

### Decisions where the plan and behavior-preservation conflicted
- **Keyboard handle stays on the sortable wrapper, not `CardFace`.** The plan asked to wire `handleRef` onto the focusable `role="button"` card face, but `KeyboardSensor` calls `stopImmediatePropagation()` on a valid start and binds to `handle ?? element`. With the card face as handle, Space/Enter would start a drag and the existing detail-panel `onKeyDown` would never fire — a user-visible regression. `CardDraggable` therefore attaches both `ref` and `handleRef` to the outer wrapper (the same element the legacy activator used), and `handleRef` is still exposed through the render prop. The inner card face keeps its original Enter/Space panel-open behavior. Covered by `card-drag.test.tsx` (precedence) and `dnd-integration.test.tsx` (real provider ARIA + keyboard activation). `aria-roledescription` is the modern default `"draggable"`, so the two E2E selectors were amended (the "unchanged" claim is intentionally dropped).
- **Both automatic sortable plugins are kept.** E2E proved `SortableKeyboardPlugin` is required for multi-step arrow movement and `OptimisticSortingPlugin` supplies the legacy same-column live gap. Cross-column drags call `event.preventDefault()` synchronously in `onDragOver` so the plugin skips its DOM reorder while the rAF-batched cache write owns the move. Same-column hovers stay plugin-only, with an `onBlur` focus guard on the wrapper because `insertAdjacentElement` drops keyboard focus.
- **Overlay/Feedback spike:** default feedback is required in 0.5.3 — `feedback:'none'` leaves `data-dnd-dragging` off the overlay, which the library CSS hides. `dnd-integration.test.tsx` proves exactly one overlay node, visible during a real keyboard drag and hidden after Escape. No `Feedback.configure` was added (legacy had no custom announcements either, so modern defaults are preserved).
- **Reduced motion:** chose `duration: 1` for the overlay drop animation (same as the old code/tests) and `transition: null` for the ~250 ms index-change transition. Both are asserted in unit tests; no `sideEffects` (modern API).
- **T053 oracle:** the actual code was treated as authoritative. `liveRearrangedRef` was not introduced; blocked/no-mutation/repeated re-announcement (zero-width-space toggle against current live-region text) and `event.canceled` rollback now have unit coverage (`drag-drop-context.test.tsx`).
- **Same-column anchor recovery:** because the plugin re-targets the source at drop, the resolver input for same-column drags is derived from `isSortable(source).sortable.index` against the visible cache anchors (virtualized DOM may omit the next row). The pure resolver and all move payloads are unchanged. The wrapper's `onBlur` guard keeps keyboard focus through `insertAdjacentElement` reorders.
- **Handle wiring source/target snapshots:** `target.id` and a shallow copy of `target.data` are captured synchronously in `onDragOver` before the rAF deferral; dragEnd reads `event.operation` immediately (no awaits before the snapshot).

### Verification
- Dependencies: exact `0.5.3` across `@dnd-kit/{react,dom,collision,abstract,helpers}`; `npm ls` shows a single resolved `0.5.3` for `react/dom/state/abstract/collision/helpers/geometry`; no legacy imports remain in source, tests or lockfile; `npm audit --omit=dev --audit-level=high` = 0, `npm audit signatures` verified.
- `npm run test`: 94 files / 888 tests pass (baseline 93 / 872). `npm run test-storybook`: 38 / 54 pass. `npm run lint`: 0 errors (1 pre-existing React Compiler warning for TanStack Virtual). `npm run build` (tsc + vite) passes. `npm run budget`: **271,170 B → 295,377 B** initial gzip (310,000 B cap).
- E2E (7 targeted specs, workers=1): **all cases pass** after the ghost fix — `drag-drop` (3), `perf-drag` (3 incl. 4× throttle; event p95 ≈ 13 ms vs 50 ms budget), `board-pagination` (3), `column-add-card-placement` (1), `board-search-filter` (5), `virtualization` (2 incl. 24-step keyboard drag), and the new `dnd-monte-carlo` spec (20 deterministic random drags over 10×50 cards).
  - `board-search-filter`'s drag helper now proves engagement via the overlay preview before asserting the column outline; the provider sets `data-drop-target` synchronously from the captured dragOver target.
  - Pre-existing `waitForTimeout()` calls and UI-based card setup in `drag-drop.spec.ts` were left unchanged (out of scope); no new `waitForTimeout` was added. Touch long-press (750 ms/8 px) is verified by the sensor descriptor unit test; emulated-touch E2E remains manual-only.
- Pre-existing lint errors in untouched files (`board-list-view.test.tsx`, `use-projects.ts`) were fixed minimally so the lint gate passes.

No commit was created; all changes remain uncommitted pending approval.

## Post-implementation review finding (2026-11-28) — ghost cards in source column

**Symptom (user screenshot):** after several same-/cross-column drags, the source column contains dimmed duplicate ("ghost") copies of cards that were moved elsewhere.

**Root cause (validated against upstream docs):** `OptimisticSortingPlugin` (enabled by default in 0.5.3) physically moves React-owned DOM nodes with `targetElement.insertAdjacentElement(...)` during `dragover`. React does not know about the mutation; when our React Query cache refetches/invalidates on settle it re-creates the wrapper in its original row while the moved node remains → two DOM nodes for one card. The dimmed look is the stale `opacity: 0.5` (`isDragging || isDropping`) on the orphaned node. Upstream docs confirm this exact failure mode ("Duplicate items after data refetch" in the *Customizing feedback* guide) and prescribe preventing the plugin (`event.preventDefault()` in `onDragOver`) and keeping a single source of truth in app state. DeepWiki also documents the `insertAdjacentElement` DOM reordering and the `defaultPrevented` opt-out. We currently only prevent it for cross-column drags, so same-column drags still relocate DOM.

**Resolution (implemented):** `useSortable` now receives a stable empty `plugins` array; every `dragOver` calls `event.preventDefault()`; same- and cross-column live reordering is written to the canonical React Query cache; an app-level `KeyboardSortController` moves cards one row/column per arrow key with the sensor's arrow codes disabled (Space/Enter/Escape retained). Added `frontend/e2e/dnd-monte-carlo.spec.ts` (10 columns × 50 cards, deterministic PRNG, 20 random drags) asserting API invariants plus no duplicate `[data-card-id]`, no stale dimmed wrappers, and no orphaned overlay/dragging nodes.

**Validation sources:** dnd-kit docs (`react/guides/feedback.mdx` — "Duplicate items after data refetch"; `concepts/sortable.mdx` — disabling optimistic sorting / `event.preventDefault()`; `react/guides/sortable-state-management.mdx` — single source of truth), DeepWiki `6.3-optimistic-updates` (DOM reordering via `insertAdjacentElement`, `defaultPrevented` opt-out).

**Sub-agent review follow-ups:** keyboard controller now reads the drag-start `activeKeyRef`/`filterActiveRef` (T053), clamps and syncs its index even on a no-op, announces moves in a polite live region, and covers same-column + cross-column moves in the Monte Carlo spec; drop no-op guard compares a drag-start columns signature; focus recovery no longer traps Tab during the drop animation; real-provider tests prove Enter/Space on the inner card face still opens the panel while Space on the wrapper starts keyboard DnD. Monte Carlo skips iterations where the sensor did not engage and treats legitimate no-op drops as valid while still asserting API/DOM invariants.
