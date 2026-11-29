# T057: DnD provider invariants and race matrix

## Goal

Close the T054 ghost-card regression at the layer where it actually occurred:
the React Query cache / DOM boundary in `drag-drop-context.tsx`. Add (1) a
DOM-node conservation oracle, (2) a stateful model of the column cache, and
(3) a bounded interleaving matrix for `dragOver` rAF batches, query refetch and
`drop`. Also add the cheap PBT/metamorphic laws for the unchanged pure
`drop-resolver.ts` / `drag-over-cache.ts` (P1 within this task).

**Do not claim the pure resolver tests are the ghost-bug guard** — T054 records
the resolver and move payloads as unchanged; the bug was
`OptimisticSortingPlugin` relocating React-owned DOM nodes via
`insertAdjacentElement` followed by a refetch.

## Depends On

- T056 (fast-check / test tooling)
- T054 (modern `@dnd-kit/react` provider, plugin disabled, cache-driven reordering)
- T021, T047 (virtualization, render budget, pinning)
- T053, T050 (active-filter query-key and anchor semantics)

## Phase:

3

## Critical:

Yes (regression guard for the user-visible ghost-card bug)

## Spec References

- `specs/testing-strategies/02-invariant-catalog.md` — DnD invariants
- `specs/testing-strategies/03-randomized-e2e-playbook.md` — engagement, coverage gates, replay
- `specs/tasks/T054-upgrade-from-dnd-kitcore-to-dnd-kitreact.md` — ghost root cause and validated fix
- `frontend/CONVENTIONS.md` — targeted cache invalidation, capture `dragSource` at drag start
- `frontend/src/features/cards/{drag-drop-context.tsx,drag-over-cache.ts,drop-resolver.ts}`
- `frontend/src/features/columns/{column-card-list.tsx,column-droppable.tsx}`

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/src/features/cards/drag-drop-context.invariants.test.tsx` (new) | Stateful model test: reference `Map<columnId, cardId[]>` driven by generated dragOver/drop/cancel/refetch commands; assert cache == model after every step, no stale rAF write after `dragEnd`. |
| `frontend/src/features/cards/dnd-race.test.tsx` (new) | Bounded interleaving matrix using vitest fake timers and injected rAF/refetch/drop callbacks. **Do not use `loom`** — it instruments Rust atomics and cannot observe React state. |
| `frontend/src/features/cards/drop-resolver.property.test.ts` (new) | fast-check laws: generated column/filter shapes always yield a valid anchor or explicit blocked reason; anchor ids exist in visible cards; A→B→A round-trip; filter monotonicity. Needs a filter-active fixture to reach those branches. |
| `frontend/src/features/cards/drag-over-cache.property.test.ts` (new) | Generated drag-over snapshots: no card loss/duplication, blocked reasons exhaustive for filter/unloaded-tail states. |
| `frontend/src/features/cards/drag-drop-context.test.tsx` | Extend existing unit cases for `event.canceled` rollback and blocked announcements with the new invariants; keep original assertions. |
| `docs/lessons/frontend.md` | Append dated lesson on DOM-vs-cache oracles and plugin/refetch collisions. |

## Implementation Steps

1. **TDD / harness self-test:** temporarily re-enable `OptimisticSortingPlugin` DOM relocation (or inject a duplicate node), show the DOM-conservation assertion fails with a duplicate `[data-card-id]`, then restore the plugin-free code and show green. This proves the oracle catches the T054 defect class; it is not a product regression.
2. Build the reference model and generator: commands = `dragOver(target,index)`, `dragEnd`, `cancel`, `refetch`, `blockedDrop`; preconditions keep sequences legal. Use a fixed seed and log it.
3. Add the bounded interleaving matrix (rAF callback vs refetch vs drop), asserting exactly one copy per card id in every schedule. Use fake timers, not real waits.
4. Add pure PBT/metamorphic laws with shrinking and commit any generated regression seeds.
5. Add coverage gates only for reachable states: with `embed_limit=10`, the existing 10×50 board already reaches `blocked/unloaded-tail` (10 visible < 50 total); only **filtered** branches need a new filter-active fixture. Record skip counts where a branch is unreachable.
6. Run `npm run test`, targeted E2E (`drag-drop`, `virtualization`, `board-search-filter`) with `--workers=1`, then `npm run lint`/`build`. No `waitForTimeout()`. After `git add`, regenerate `specs/testing-strategies/00-analysis-summary.md` with the README commands.
7. Append lessons; leave changes uncommitted until approval.

## Constraints

- No product behavior change: do not alter move payloads, cache keys, sensor configuration, or resolver logic.
- Keep `OptimisticSortingPlugin` disabled; tests must detect a regression that re-enables DOM relocation.
- Invariant oracles only — no hard-coded DOM text after generated sequences.
- Do not use `document.querySelector` for focus management; assert focus via real elements.
- No commit without explicit approval.

## Acceptance Criteria

- [ ] **Primary oracle:** for every enumerated schedule of rAF `dragOver`, refetch resolution and `drop` (≥3 interleavings, vitest fake timers, no real waits), exactly one `[data-card-id]` per id exists and cache == model; run with `npm run test -- drag-drop-context.invariants.test.tsx dnd-race.test.tsx` and reproduce the T054 sequence.
- [ ] "Orphaned wrapper" is defined as: no element with a React-owned render root lacks a corresponding `[data-card-id]` in the post-refetch DOM.
- [ ] No stale rAF write lands after `dragEnd`; harness self-test (planted duplicate node) fails before the fix and passes after.
- [ ] Pure resolver/cache PBT laws pass with shrinking; regression seeds present at a named path and included in the uncommitted change set.
- [ ] Filtered-branch counters are >0 with the filter-active fixture; `unloaded-tail` uses the existing 10×50 board; unreachable branches report skip counts instead of silently passing.
- [ ] `npm run test` plus `npm run test:e2e -- --workers=1 e2e/drag-drop.spec.ts e2e/virtualization.spec.ts e2e/board-search-filter.spec.ts` pass; no new `waitForTimeout()`; summary regenerated after `git add`.
- [ ] Lessons appended to `docs/lessons/frontend.md`; no commit without approval.

## Notes

Created from `specs/testing-strategies/00-analysis-summary.md` P0 group `DND-STATEFUL` and the 2026-11-29 review finding that P0 had been misdirected to pure resolver files.
