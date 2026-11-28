# T068: Keep testing analysis reproducible

## Goal

Make `specs/testing-strategies/` self-maintaining: the generated summary must
always match the currently tracked tree and the committed analysis inputs, and
stale output must fail CI rather than being committed silently. Covers the
`README.md` reproducibility contract and `scripts/` that no other task owns.

## Depends On

- T056, T057, T058, T059, T060, T061, T062, T063, T064, T065, T066, T067, T069 — land this **last**: every earlier task adds tracked files, which changes the `git ls-files` inventory and invalidates the generated summary. All earlier tasks also regenerate the summary after `git add`.

## Phase:

1

## Critical:

No

## Spec References

- `specs/testing-strategies/README.md` — regeneration commands and SHA-256 freshness contract
- `specs/testing-strategies/scripts/{build-analysis-db,query-analysis,check-analysis}.py`
- `specs/testing-strategies/scripts/analysis-inputs.json`
- `.github/workflows/`

## Files to Create/Modify

| File | Change |
|---|---|
| `.github/workflows/testing-analysis.yml` (new, dedicated) | Add a CI check: stage nothing, run the three regeneration commands against the checked-out tree, assert `check-analysis.py` PASS and `git diff --exit-code -- specs/testing-strategies/00-analysis-summary.md`; ensure no DB/temp artifacts are produced in the repo. T056/T061 own the existing backend/workflow files. |
| `specs/testing-strategies/scripts/check-analysis.py` | Optionally add a `--check` mode that regenerates the summary in memory and byte-compares without writing (the existing SHA-256 checks already detect hand edits/staleness). |
| `specs/testing-strategies/README.md` | Document the CI gate, the post-`git add` regeneration rule, and the procedure for adding new tracked files/rules. |
| `specs/testing-strategies/scripts/analysis-inputs.json` | Update only when tracked files move or strategy labels change; document each change in the task that causes it. |
| `docs/lessons/ci-quality.md` | Append dated lesson on generated-artifact freshness checks. |

## Implementation Steps

1. **TDD:** first make CI fail with an intentionally stale summary (modify a number); record the red output.
2. Add the CI job using the exact commands from the README (repo root, no external sqlite CLI needed).
3. Verify the job passes on a clean tree and fails on: stale summary, changed `analysis-inputs.json`, inventory mismatch, or hand-edited summary.
4. Confirm no `.sqlite`, `.tmp`, `__pycache__` or `.pyc` files are created in the repo by the job.
5. Update README and lessons; leave uncommitted until approval.

## Constraints

- The DB remains disposable and is never committed; only the generated summary and durable inputs are tracked.
- Inventory is `git ls-files` — CI checks out a committed tree, so no staging nuance applies there; local contributors must rebuild after `git add`.
- No commit without explicit approval.

## Acceptance Criteria

- [ ] From repo root the three README commands (build → query → check against `/tmp/opencode/kanpad-testing-analysis/analysis.sqlite`) all exit 0 and `check-analysis.py` stdout contains `PASS` (inventory parity, label/enum validity, recommendation coverage, no silently-unmatched rule, SHA-256 freshness).
- [ ] On a clean tree `git diff --exit-code -- specs/testing-strategies/00-analysis-summary.md` is clean; four seeded cases fail the job: stale summary, hand-edited summary, changed `analysis-inputs.json` without regeneration, added tracked file (inventory mismatch).
- [ ] `find specs/testing-strategies \( -name '*.sqlite' -o -name '*.tmp' -o -name '__pycache__' -o -name '*.pyc' \)` returns nothing after the job.
- [ ] README documents regeneration, CI gate and local post-`git add` rule; lessons appended to `docs/lessons/ci-quality.md`; no commit without approval.

## Notes

Created from the 2026-11-29 coverage audit: no task owned the reproducibility of `README.md` and `scripts/`.
