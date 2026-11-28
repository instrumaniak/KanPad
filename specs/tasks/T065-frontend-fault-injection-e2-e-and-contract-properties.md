# T065: Frontend fault injection E2E and contract properties

## Goal

Verify that the frontend stays consistent when its API degrades, and that every
API client produces/parses contract-conformant payloads under generated inputs.
This closes `FAULT-E2E` (36 files, 34 P1) and `CONTRACT-FAULT` (12 files, 10 P1).
Browser-side faults do **not** reach the server — pair them with backend checks
from T059/T064 when DB state matters.

## Depends On

- T056 (tooling)
- T057 (DnD provider cache oracles)
- T050, T051 (filter/pagination E2E conventions)
- T059, T064 (backend assertions paired with browser faults when DB state matters)

## Phase:

1

## Critical:

No

## Spec References

- `specs/testing-strategies/04-fault-injection-playbook.md`
- `specs/testing-strategies/01-strategy-catalog.md` — contract-property caveat (`schema.d.ts` is types-only)
- `frontend/src/features/*/*.api.ts`, `frontend/src/lib/api/{client.ts,schema.d.ts}`
- `frontend/src/mocks/handlers.ts`, `frontend/src/test-setup.ts`
- `frontend/CONVENTIONS.md`, `AGENTS.md` (API-based setup, no `waitForTimeout()`)

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/e2e/fault-injection.spec.ts` (new) | `page.route()` + `addInitScript()` faults: abort/500/429+`Retry-After`/latency/partial body/never-settle on mutating flows; deterministic decision tables, not probabilities. Assert no ghosts, neutral messages, exactly one mutation, convergence to API state. |
| `frontend/src/features/**/*.api.contract.test.ts` (new, per API module) | fast-check generated valid payloads; `schema.d.ts` and `ApiResponse`/`ApiError` are **types only**, so assert `apiFetch` wrapper request construction and error mapping at runtime; list payload shapes that remain compile-time-only as manual review. |
| `frontend/src/mocks/handlers.ts` | Add deterministic fault handlers reused by unit and E2E tests. |
| `frontend/src/features/cards/drag-drop-context.test.tsx` | Extend blocked-drop feedback cases to 429/abort paths (patch issued at drop, not mid-drag). |
| `docs/lessons/frontend.md` | Append dated lesson on browser-vs-server fault layers. |

## Implementation Steps

1. **TDD / harness self-test:** inject a duplicate DOM node under a 500 fault, show the no-ghost assertion fails, restore and record green. Resolver-blocked feedback (`announceBlocked`) and network-failure feedback (`mutateAsync` catch) are different paths — assert them separately.
2. Build fault rules with deterministic schedules (`inject`, `pass`, `pass`); match method **and** URL so faults do not hit refetch GETs.
3. For each mutating flow, verify via a different GET/DB call after the fault; assert neutral error copy and stable error codes, not engine-specific messages.
4. Add runtime contract properties for each API module against the `apiFetch` wrapper's request construction and error mapping; keep types-only checks in `tsc` and list them as manual review.
5. Run E2E with `npm run test:e2e -- --workers=1 e2e/fault-injection.spec.ts`; no `waitForTimeout()`; API-based setup. Mutations have `retry: false`, so define "one mutation" as one PATCH per **user action**.
6. Append lessons; regenerate `specs/testing-strategies/00-analysis-summary.md` after `git add`; leave uncommitted until approval.

## Constraints

- Browser-injected faults never reach the server — do not use them to claim DB persistence; pair with T059/T064.
- No probability-based faults in CI gates; those belong in nightly chaos sweeps only.
- No new `waitForTimeout()`; no UI-based test setup.
- No commit without explicit approval.

## Acceptance Criteria

- [ ] Deterministic decision tables (`inject`,`pass`,`pass`) cover 500, 429+Retry-After, abort, latency, partial-body, never-settle and storage wipe; no duplicate/orphan/lost entities and convergence to API state.
- [ ] One PATCH per user action (mutations have `retry:false`); neutral error copy and stable problem+json code; final state verified via a second GET/DB call; resolver-blocked and network-failure feedback asserted separately.
- [ ] Browser faults paired with a T059/T064 backend assertion whenever DB state matters; generated request/error-shape properties cover every named `*.api.ts` via `apiFetch`, with types-only shapes listed as manual review.
- [ ] `npm test`, `npm run lint`, `npm run build`, and `npm run test:e2e -- --workers=1 e2e/fault-injection.spec.ts` pass; harness self-test red/green recorded; summary regenerated after `git add`; lessons appended; no commit without approval.

## Notes

Created from `specs/testing-strategies/00-analysis-summary.md` groups `FAULT-E2E` and `CONTRACT-FAULT` after the 2026-11-29 coverage audit.
