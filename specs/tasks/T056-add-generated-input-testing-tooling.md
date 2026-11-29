# T056: Add generated-input testing tooling

## Goal

Install and pin the tooling required by the first wave of invariant-driven tests:
`fast-check` for frontend properties, `proptest` for Rust properties/state
machines, StrykerJS + `cargo-mutants` for mutation grading, and a nightly-only
`cargo-fuzz` crate. Add CI entry points and guards so later tasks can rely on
these tools being present and correctly configured. **This task only sets up
tooling** — it does not add the domain tests themselves.

## Depends On

(None — prerequisite for T057, T058, T059, T060, T061)

## Phase:

3

## Critical:

Yes (all first-wave test tasks depend on it)

## Spec References

- `specs/testing-strategies/01-strategy-catalog.md` — "Tooling prerequisites (not yet installed)"
- `specs/testing-strategies/05-mutation-and-fuzzing.md` — Stryker/cargo-mutants/cargo-fuzz setup
- `specs/testing-strategies/00-analysis-summary.md` — ranked first wave
- `AGENTS.md` — TDD, CI conventions, no commit without approval
- `frontend/package.json`, `backend-rs/Cargo.toml`, `.github/workflows/`

## Files to Create/Modify

| File | Change |
|---|---|
| `frontend/package.json`, `frontend/package-lock.json` | Add `fast-check` exact-pinned; exact-pin `@stryker-mutator/core` and `@stryker-mutator/vitest-runner` at **10.1.1** (floor ≥10.1.1; older runners do not support Vitest 5 and can report all mutants as survived). Add npm scripts for PBT and diff-scoped mutation runs. |
| `backend-rs/Cargo.toml`, `Cargo.lock` | Add `proptest` to `[dev-dependencies]`; create a **separate fuzz crate** (`backend-rs/fuzz/`) excluded from the main workspace, with `arbitrary` and a sanitizer-friendly profile. Keep `unsafe_code = "forbid"` in the main crate. |
| `backend-rs/fuzz/Cargo.toml`, `backend-rs/fuzz/fuzz_targets/*.rs`, `.gitignore` | Fuzz public `key_between` with arbitrary strings (`validate_order_key` is private) and `card_filters::escape_like_pattern`; commit any failing inputs under `backend-rs/fuzz/corpus/`. |
| `scripts/mutation-gate.mjs` (new) | Wrapper: compute `git diff -U0`, pass changed-file globs to Stryker via `--mutate`, and fail when a changed-line survivor has `coveredBy` set but `testsCompleted === 0`. |
| `.github/workflows/backend-rs.yml`, `.github/workflows/frontend-storybook.yml` | Add CI jobs: PBT/proptest on every run; diff-scoped mutation on PRs; nightly fuzz and full mutation sweep. T068 owns the separate `testing-analysis.yml`. |
| `specs/testing-strategies/01-strategy-catalog.md` | Record the exact installed versions after setup (replace the "not yet installed" note). |

## Implementation Steps

1. **TDD:** first add a failing smoke test that imports `fast-check`/`proptest` and asserts a trivial property; record the red output (missing dependency) before installing.
2. Install and pin the frontend dependencies; verify `npm run test` still passes and the lockfile is consistent (`npm ci`).
3. Add `proptest` to backend dev-dependencies; verify `cargo test` still passes with no new warnings.
4. Configure Stryker with `vitest-runner`: **harness self-test** — plant a mutant with `coveredBy` set and `testsCompleted === 0`, verify the gate exits non-zero with that diagnostic, then restore and show green.
5. Create the fuzz crate and two public-API targets (`key_between`, `escape_like_pattern`); verify `cargo +nightly fuzz build` succeeds in a nightly job only. Do not gate PRs on fuzzing.
6. Wire CI jobs with bounded runtimes; add a short README section documenting how to run each tool locally. After `git add`, regenerate `specs/testing-strategies/00-analysis-summary.md` with the README commands so the T068 gate stays green.
7. Append a dated lesson to `docs/lessons/ci-quality.md` about version pinning and the Stryker/Vitest guard. Do not commit without explicit approval.

## Constraints

- No application behavior changes; no source logic edits beyond configuration and placeholder fuzz targets.
- Mutation testing applies to **production code only**; never mutate `.test.*` files or `#[cfg(test)]` modules.
- Fuzzing requires nightly and a separate crate — keep it out of PR gates.
- `proptest-regressions/` and `fuzz/corpus/` files from later tasks must be present at a named path, replayable, and included in the uncommitted change set; commit only after approval.
- Follow `AGENTS.md`: TDD, no `waitForTimeout()` in E2E, no commit without approval.

## Acceptance Criteria

- [ ] `fast-check`, `proptest`, `@stryker-mutator/{core,vitest-runner}` at exactly 10.1.1, and `cargo-mutants` are exact-pinned; `npm ci` reproduces them; `cargo +nightly fuzz build` succeeds from `backend-rs/fuzz/`.
- [ ] From `frontend/`: `npm test && npm run test-storybook && npm run lint && npm run build`; from `backend-rs/` with the documented Cargo env vars: `cargo test`; all exit 0, no new warnings.
- [ ] Negative test: a planted mutant with `coveredBy` set and `testsCompleted === 0` makes `scripts/mutation-gate.mjs` exit non-zero with the diagnostic in the log; the test is committed in the change set.
- [ ] PR jobs fail when the smoke property is broken; nightly jobs are scheduled-only and declare wall-clock timeouts.
- [ ] Tooling versions recorded in `specs/testing-strategies/01-strategy-catalog.md`; summary regenerated after `git add`; lesson appended to `docs/lessons/ci-quality.md`; no commit without approval.

## Notes

Created from the 2026-11-29 four-angle review of `specs/testing-strategies/`: none of these tools were present, and an unpinned Stryker install against Vitest 5 can silently report every mutant as survived.
