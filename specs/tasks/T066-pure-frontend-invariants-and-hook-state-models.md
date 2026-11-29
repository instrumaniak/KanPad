# T066: Pure frontend invariants and hook state models

## Goal

Apply generated-input testing to the pure frontend helpers and React Query
hooks: algebraic laws for sorting/filtering/date and string utilities, and a
stateful model for each hook's async cache behavior. Closes `PURE-INVARIANTS`
(14 files, 6 P1) and `STATEFUL-UI` (11 files, 11 P1).

## Depends On

- T056 (`fast-check` tooling)

## Phase:

3

## Critical:

No

## Spec References

- `specs/testing-strategies/02-invariant-catalog.md` — Board list, sorting and shared utilities
- `frontend/CONVENTIONS.md` — targeted cache invalidation, capture state at interaction start
- `frontend/src/features/boards/board-view/{board-list-sort,filter-cards-by-title,filter-columns-by-filters}.ts`
- `frontend/src/features/cards/date-utils.ts`, `frontend/src/lib/{utils,error-messages,toast-helpers}.ts`, `frontend/src/features/labels/label-colors.ts`
- `frontend/src/features/*/use-*.ts`, `frontend/src/hooks/*.ts`

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/src/features/boards/board-view/*.property.test.ts` (new) | fast-check laws: sort/filter preserves the multiset of ids, is idempotent and stable for equal keys; adding a filter never adds results; clearing filters restores unfiltered order. |
| `frontend/src/features/cards/date-utils.property.test.ts`, `frontend/src/lib/*.property.test.ts`, `frontend/src/features/labels/label-colors.property.test.ts` (new) | `parseDate` idempotence/totality on ISO `yyyy-MM-dd` strings with `TZ=UTC`; **do not** claim `formatDueDate` (returns `'Today'` / `'MMM d, yyyy'`) is inverse. String/color helpers: idempotent normalization and totality. |
| `frontend/src/features/*/use-*.model.test.tsx`, `frontend/src/hooks/*.model.test.tsx` (new) | Stateful model: generated fetch success/error/refetch/unmount sequences vs a reference store. React Query intentionally retains cache after unmount (5-min `staleTime`; cleared only on session reset), so assert **no cache write after unmount** and **no stale observer/UI after refetch**, not cache eviction. |
| `docs/lessons/frontend.md` | Append dated lesson. |

## Implementation Steps

1. **TDD / harness self-test:** invert the filter predicate (or use a deliberately stale reference store), show the monotonicity/model assertion fails, then restore and record green. Current helpers already satisfy these laws.
2. Define generators for titles, filters, dates/labels and hook events; use fixed seeds and log them; commit shrinking regressions.
3. Add algebraic laws with coverage gates only for reachable states.
4. For hooks, model observable data as a `Map` and drive commands through the real hook with a test QueryClient; assert observer/UI state == model after each step and record any post-unmount cache write as a failure.
5. Run `npm run test && npm run lint && npm run build` from `frontend/`; no product behavior changes. Regenerate `specs/testing-strategies/00-analysis-summary.md` after `git add`.
6. Append lessons; leave uncommitted until approval.

## Constraints

- Do not change sort/filter semantics to satisfy a generated case — assert the current contract and document any discovered defect.
- No `waitForTimeout()`; no UI setup for hook tests.
- Do not duplicate T057's DnD-specific cache model.
- No commit without explicit approval.

## Acceptance Criteria

- [ ] Algebraic laws (multiset preservation, idempotence, stable sort, filter monotonicity, `parseDate` ISO idempotence with `TZ=UTC`) pass for every named helper; fixed seeds logged and shrinking regressions in the change set.
- [ ] Hook observer/UI state equals the reference model after every generated async step; no cache write after unmount, no stale UI after refetch (cache cleared only on session reset).
- [ ] Reachable-state counters >0; harness self-test red/green recorded; `npm test && npm run lint && npm run build` pass from `frontend/`; summary regenerated after `git add`; lessons appended; no commit without approval.

## Notes

Created from `specs/testing-strategies/00-analysis-summary.md` groups `PURE-INVARIANTS` and `STATEFUL-UI` after the 2026-11-29 coverage audit.
