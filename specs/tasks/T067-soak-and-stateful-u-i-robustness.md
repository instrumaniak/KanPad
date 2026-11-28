# T067: Soak and stateful UI robustness

## Goal

Add long-running random workloads and randomized interaction sequences for the
stateful UI containers. Detect leaks, render-count drift, duplicated rows,
focus traps and crashes that short example-based tests cannot. Closes `SOAK`
(5 files, 5 P1) and the tractable part of `UI-ROBUSTNESS` (the stateful container
subset; presentational leaves' PBT/visual-snapshot recommendations are owned by T069).

## Depends On

- T056 (tooling)
- T060 (Monte Carlo E2E patterns, replay/coverage gates)
- T046, T047 (performance harness and existing perf specs)

## Phase:

1

## Critical:

No

## Spec References

- `specs/testing-strategies/01-strategy-catalog.md` — soak / random workload
- `specs/testing-strategies/03-randomized-e2e-playbook.md` — seeds, replay, engagement
- `frontend/e2e/perf-{drag,scroll,load-heap}.spec.ts`
- `frontend/src/lib/perf-profiler.tsx`, `frontend/src/features/boards/board-view/render-budget.test.tsx`
- `AGENTS.md` — no `waitForTimeout()`, API-based setup

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/e2e/soak.spec.ts` (new) | Long seeded random workload (drag/scroll/create/delete/filter) with bounded mounted rows, stable heap, no duplicate `[data-card-id]`, no console errors; nightly job, bounded PR smoke variant. |
| `frontend/e2e/perf-{drag,scroll,load-heap}.spec.ts` | Add invariant checks to existing perf probes; keep current budgets. |
| `frontend/e2e/ui-robustness.spec.ts` (new) | Random interaction sequences on the stateful containers named in `analysis-inputs.json` (`react-ui-stateful`): card detail panel, column, board view, note editor/detail, checklist section; assert no crashes/focus traps/data loss. |
| `docs/perf-budgets.md`, `docs/lessons/frontend.md` | Record soak thresholds and lessons; keep the doc's strict freshness rule. |
| `.github/workflows/` | Add the nightly soak job and bounded PR smoke variant; `PerfProfiler` records only in DEV, so use the Vite dev server. |

## Implementation Steps

1. **TDD / harness self-test:** plant a duplicate mounted row (or an unbounded render counter), show the soak assertion fails, restore and record green. The current code already keeps mounted rows bounded.
2. Reuse T060's seeded PRNG, engagement checks, skip counters and replay logging; log seed, action history and mounted row ids.
3. Add heap/render probes from `perf-profiler.tsx`; assert bounds rather than exact numbers.
4. Keep presentational components out of scope — their PBT/visual-snapshot recommendations are owned by **T069**, not manual-review-only as previously worded.
5. Run with `npm run test:e2e -- --workers=1 e2e/soak.spec.ts e2e/ui-robustness.spec.ts`; PR smoke ≤2 min, nightly ≤20 min with a committed seed list. No `waitForTimeout()`.
6. Document thresholds, append lessons, regenerate `specs/testing-strategies/00-analysis-summary.md` after `git add`; leave uncommitted until approval.

## Constraints

- Soak/fuzz-style sweeps are nightly; PR runs stay bounded.
- No `waitForTimeout()`; API-based setup; no shared DB state between workers.
- Do not tighten/loosen existing bundle and render budgets silently.
- No commit without explicit approval.

## Acceptance Criteria

- [ ] `npm run test:e2e -- --workers=1 e2e/soak.spec.ts` runs ≥500 seeded actions on the >100-card fixture with the DEV server; after forced GC heap ≤ baseline +5 MB per 10 cycles and ≤150 MB absolute; mounted `[data-card-id]` count stays within the virtualization cap at every step; board-view render commits stay within `docs/perf-budgets.md`.
- [ ] Zero uncaught exceptions and zero console `error` events outside a documented allowlist; harness self-test red/green recorded.
- [ ] `ui-robustness.spec.ts` runs the seeded sequence over the five named stateful containers; after each action entity count/order equals a separate GET and focus reaches the expected element within ≤10 Tab presses.
- [ ] Replay from logged seed, action history and mounted ids reproduces failures; PR smoke ≤2 min, nightly ≤20 min with committed seed list.
- [ ] Thresholds documented in `docs/perf-budgets.md` (freshness rule preserved); summary regenerated after `git add`; lessons appended; no commit without approval.

## Notes

Created from `specs/testing-strategies/00-analysis-summary.md` groups `SOAK` and the stateful subset of `UI-ROBUSTNESS` after the 2026-11-29 coverage audit.
