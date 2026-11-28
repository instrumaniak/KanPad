# T061: Mutation and fuzz CI gates

## Goal

Turn mutation testing and fuzzing into repeatable CI signals after T056 installs
the tools. Mutation grading applies **only to production source**; test files
are reviewed for assertion quality manually. Fuzzing stays a nightly job with a
committed regression corpus, never a PR blocker.

## Depends On

- T056 (tooling and version pins)
- T058, T063 (the tests that kill mutants in the graded critical modules)
- T068 owns `specs/testing-strategies/README.md` and `testing-analysis.yml`; this task only adds a short "run mutation/fuzz locally" subsection before T068 lands

## Phase:

1

## Critical:

No

## Spec References

- `specs/testing-strategies/05-mutation-and-fuzzing.md`
- `specs/testing-strategies/01-strategy-catalog.md` — "Tooling prerequisites"
- `specs/testing-strategies/00-analysis-summary.md` — `MUTATION` / `FUZZ` groups
- `thekevinscott.github.io/testing-conventions/reference/checks/mutation` — diff-scoped binary gate
- `.github/workflows/`

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/stryker.conf.json` (new) | Stryker config for Vitest 5 with `@stryker-mutator/* ≥10.1.1`; mutate production `src/` only, exclude `*.test.*` and stories; guard `testsCompleted === 0` as a tool failure. |
| `backend-rs/.cargo/mutants.toml` (new) | `cargo-mutants` config scoped to critical modules (`order_key.rs`, `rebalance.rs`, `card_filters.rs`) with `--in-diff` PR mode. |
| `backend-rs/fuzz/fuzz_targets/*.rs` | Replace placeholder targets with real ones for public `key_between` (`validate_order_key` is private) and `escape_like_pattern`; commit known failing inputs under `backend-rs/fuzz/corpus/`. |
| `.github/workflows/backend-rs.yml`, `.github/workflows/frontend-storybook.yml` | Add diff-scoped mutation jobs on PRs and nightly full mutation/fuzz jobs. |
| `docs/lessons/ci-quality.md` | Append dated lesson on surviving-mutant review and fuzz corpus hygiene. |

## Implementation Steps

1. **TDD:** inject one known mutant into a critical production line (e.g. invert the `>` in a between-bounds check) and verify the mutation job fails; record the red output.
2. Configure Stryker with explicit production-only globs and the Vitest 5 compatibility guard; verify a run reports killed/survived mutants with `testsCompleted > 0`.
3. Configure `cargo-mutants` diff-scoped on PRs; document exempting equivalent mutants with a reason.
4. Replace the fuzz placeholders with structure-aware targets using `arbitrary`; run with ASan/UBSan in a nightly job; commit at least one known failing byte input under `backend-rs/fuzz/corpus/` and show it replays via `cargo test`.
5. Wire CI jobs with bounded timeouts and clear failure messages; T056's `scripts/mutation-gate.mjs` handles diff-scoping. Add only a short local-run subsection to `specs/testing-strategies/README.md`; T068 owns the rest of that file.
6. Append lessons; leave all changes uncommitted until approval.

## Constraints

- Never mutate test files or `#[cfg(test)]` modules — the analysis explicitly scopes mutation to production source.
- Treat mutation score as a guide, not a target; gate on unexplained survivors on changed lines.
- Equivalent mutants must be documented as exemptions, not silently ignored.
- Fuzzing needs nightly + a separate crate; do not add it to PR gates.
- `AGENTS.md`: no commit without explicit approval.

## Acceptance Criteria

- [ ] ≥1 planted mutant in a critical line (e.g. inverted `>` in the between-bounds check) is killed by the PR job; red output recorded; surviving mutants on changed lines fail unless documented as equivalent.
- [ ] Negative test: `scripts/mutation-gate.mjs` exits non-zero for a mutant with `coveredBy` set and `testsCompleted === 0`; `@stryker-mutator/*` exact-pinned at 10.1.1.
- [ ] `cargo-mutants` runs with `--in-diff` from `backend-rs/.cargo/mutants.toml` on PRs and full-sweep nightly, with declared timeouts.
- [ ] Fuzz targets run nightly with ASan/UBSan; ≥1 known failing input is committed at `backend-rs/fuzz/corpus/` and replayed by `cargo test`.
- [ ] Local-run subsection added without conflicting with T068's ownership; lessons appended; summary regenerated after `git add`; no commit without approval.

## Notes

Created from `specs/testing-strategies/05-mutation-and-fuzzing.md` and the 2026-11-29 review finding that mutation tooling on test files grades nothing and that Stryker/Vitest 5 needs ≥10.1.1.
