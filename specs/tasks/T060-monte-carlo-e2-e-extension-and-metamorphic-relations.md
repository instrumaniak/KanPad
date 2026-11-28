# T060: Monte Carlo E2E extension and metamorphic relations

## Goal

Extend the proven `dnd-monte-carlo.spec.ts` pattern to the other mutating flows
(columns, labels/tags, checklists, notes) and add metamorphic relations to the
E2E suite. The current spec covers 20 seeded mouse drags over 10 columns × 50
cards; it does not exercise filters, unloaded tails, or non-DnD entities, and it
silently `continue`s when a card is unmounted or the sensor did not engage.
Make skips explicit, add reachable fixtures, and make replay deterministic.

## Depends On

- T056 (tooling)
- T057 (DnD provider invariants — avoid duplicating its unit-level oracles)
- T050, T051 (filters, pagination, E2E conventions)
- T053 (filtered DnD semantics)

## Phase:

1

## Critical:

No

## Spec References

- `specs/testing-strategies/03-randomized-e2e-playbook.md` — recipe, engagement, coverage gates, replay
- `frontend/e2e/dnd-monte-carlo.spec.ts`
- `frontend/CONVENTIONS.md` — API-based setup, no `waitForTimeout()`
- `frontend/playwright.config.ts` — defaults to `workers: 4`
- `AGENTS.md` — DB persistence assertions, no fixed timeouts

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/e2e/dnd-monte-carlo.spec.ts` | Add action types for columns, labels/tags, checklists and notes; count and assert skips; log seed, action history, mounted ids and a DB/storage snapshot; keep the existing API/DOM invariants. |
| `frontend/e2e/monte-carlo-fixtures.ts` (new) | Shared fixture helpers, reusing `board-pagination.spec.ts` (>100 cards, load-more stress) and `board-search-filter.spec.ts` (filter-active board) helpers. Only **filtered** drop branches need a new fixture: with `embed_limit=10`, the existing 10×50 board already reaches `blocked/unloaded-tail`. |
| `frontend/e2e/metamorphic.spec.ts` (new) | Reorder reversibility (A→B→A), move idempotence, filter monotonicity, label-toggle commutativity. Normalize ids/timestamps where an undo re-creates entities. |
| `frontend/e2e/virtualization.spec.ts` | Optionally randomize the keyboard-drag sequence; keep the existing 24-step persistence assertion as the behavior oracle. |
| `docs/lessons/frontend.md` | Append dated lesson on seeded E2E replay and coverage gates. |

## Implementation Steps

1. **TDD / harness self-test:** plant a ghost-card defect (e.g. duplicate `[data-card-id]` after a drop) and show the metamorphic/conservation assertion fails; restore and record green. Current code already restores order, so this negative test proves the oracle works.
2. Add typed action generators with preconditions; never use `Math.random()`. Log the seed and full action history at test start.
3. Prove engagement for every drag (overlay preview exists before `mouse.up()`); increment a skip counter and assert it is zero or explicitly reported — never let a non-engaged drag pass silently.
4. Reuse the existing >100-card and filter-active fixture helpers; add coverage gates only for branches those fixtures can reach (filtered drops; `unloaded-tail` is already reachable at 10 visible / 50 total).
5. Assert after each step: entity counts, unique ids across columns, API/DOM agreement, no ghosts/dimmed leftovers/orphan overlay nodes, and persistence via a different API call or DB query.
6. Run explicitly with `npm run test:e2e -- --workers=1 <spec.ts>` (config defaults to 4 workers and specs share one account/DB). No `waitForTimeout()`.
7. Document replay procedure (seed + mounted ids + initial DB snapshot), commit the minimized failing prefix as a deterministic regression spec, and verify it fails on the planted defect and passes on fixed code. Regenerate `specs/testing-strategies/00-analysis-summary.md` after `git add`; append lessons; leave uncommitted until approval.

## Constraints

- "Undo" in this app re-creates entities with new ids — do not model it as a reversible operation; normalize ids or exclude it.
- Seed reproduces action order only; replay must start from the same DB/storage state and mounted-row set.
- Keep iteration count bounded (20–50); larger sweeps belong in a nightly soak job.
- No new `waitForTimeout()`; API-based setup only.

## Acceptance Criteria

- [ ] Each action type (card/column/label/tag/checklist/note) executes ≥5 times per run; non-engaged drags are counted and the run fails if skips >0 for reachable targets.
- [ ] Coverage counters for filtered-drop are >0; `unloaded-tail` is verified reachable with the existing 10×50 board; gates fail when a required state is never exercised.
- [ ] Relations (A→B→A, move idempotence, filter monotonicity, label-toggle commutativity) pass across a committed seed list of ≥5 seeds; undo excluded/normalized.
- [ ] After each step assert entity counts, unique ids, API/DOM agreement and persistence via a second GET/DB query; run with `npm run test:e2e -- --workers=1 e2e/dnd-monte-carlo.spec.ts e2e/metamorphic.spec.ts`.
- [ ] Replay of the logged seed + mounted ids + DB snapshot fails on the planted ghost-card defect and passes on fixed code; minimized prefix committed.
- [ ] Summary regenerated after `git add`; lessons appended; no commit without approval.

## Notes

Created from `specs/testing-strategies/00-analysis-summary.md` P0 group `DND-MONTE` and the 2026-11-29 reviews (unreachable gates, skip counters, replay determinism, undo semantics).
