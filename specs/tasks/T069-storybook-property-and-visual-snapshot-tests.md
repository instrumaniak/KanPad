# T069: Storybook property and visual snapshot tests

## Goal

Own the remaining 41 `UI-ROBUSTNESS` recommendations that T067 deliberately
does not cover: generated prop combinations for the 38 `.stories.tsx` files and
visual snapshots for the three CSS-driven state files (`App.css`, `index.css`,
`toast-provider.css`). These are P2 findings and are about render robustness and
CSS-visible behavior, not randomized user sequences.

## Depends On

- T056 (fast-check tooling, Storybook/Vitest integration)

## Phase:

1

## Critical:

No

## Spec References

- `specs/testing-strategies/02-invariant-catalog.md` — UI robustness
- `specs/testing-strategies/01-strategy-catalog.md` — property-based and visual snapshot strategies
- `frontend/src/**/*.stories.tsx`, `frontend/src/{App.css,index.css}`, `frontend/src/components/ui/toast-provider/toast-provider.css`
- `frontend/src/features/cards/card.stories.tsx`, `.storybook/preview.ts`
- `AGENTS.md` — frontend conventions, TDD

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/src/**/*.property.stories.test.tsx` (or a single `storybook-props.property.test.tsx`) | fast-check generators for valid prop combinations of each story's component; assert render does not throw and produces valid ARIA roles/labels. |
| `frontend/e2e/visual-states.spec.ts` (new) | Playwright screenshot/snapshot assertions for drag highlight, blocked-drop outline and reduced-motion states across themes; pin fonts/viewport. |
| `frontend/src/components/ui/toast-provider/toast-provider.css`, `frontend/src/index.css`, `frontend/src/App.css` | Only if a snapshot reveals a defect; otherwise unchanged. |
| `docs/lessons/frontend.md` | Append dated lesson on generated story props and CSS-state snapshots. |

## Implementation Steps

1. **TDD / harness self-test:** plant a deliberately invalid ARIA role in one story's args, show the generated assertion fails, then restore and show green. This is a harness self-test, not a product regression.
2. Build generators from each story's `argTypes`/default args; keep bounded case counts for CI and log seeds.
3. Add render assertions (no throw, no invalid ARIA) for all 38 stories; commit any shrinking regressions.
4. Add visual snapshots for the three CSS files' drag/feedback states; avoid brittle full-page screenshots.
5. Run `npm run test`, `npm run test-storybook`, `npm run lint`, `npm run build`; then `git add` and regenerate `specs/testing-strategies/00-analysis-summary.md` with the README commands (T068 gate).
6. Append lessons; leave changes uncommitted until approval.

## Constraints

- No product behavior/visual design change to satisfy a snapshot; document and fix actual defects instead.
- Snapshots must be deterministic (pinned viewport, fonts, reduced-motion setting).
- Do not duplicate T067's stateful-container randomized E2E.
- No commit without explicit approval.

## Acceptance Criteria

- [ ] Generated prop cases render all 38 stories without errors or invalid ARIA; seeds and shrinking regressions committed at a named path.
- [ ] Visual snapshots cover drag highlight, blocked-drop outline and reduced-motion states in `App.css`, `index.css` and `toast-provider.css`, with pinned viewport/fonts.
- [ ] `npm run test`, `npm run test-storybook`, `npm run lint`, `npm run build` pass from `frontend/`; summary regenerated after `git add`.
- [ ] Lessons appended to `docs/lessons/frontend.md`; no commit without approval.

## Notes

Created from the 2026-11-29 coverage review: `UI-ROBUSTNESS` had 124 files but T067 only covered 6 stateful containers, and T067's "manual-review only" wording contradicted the 38 PBT + 3 visual-snapshot recommendations.
