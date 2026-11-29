# Mutation testing, fuzzing and soak tests

These techniques grade the test suite itself or explore input spaces that
example-based tests never reach. The analysis assigns **mutation testing** to
production source files (214 rows) and **test-quality review** to test files;
**fuzzing** is limited to the Rust validation boundaries. Follow TDD: write the
failing assertion/property before adding generated cases. Backend work must
follow `backend-rs/tests/README.md`.

## Mutation testing

Coverage proves a line ran; mutation testing proves an assertion would notice a
fault on that line. A mutant is a small deliberate change (`>` → `>=`, deleted
guard, constant return). If the suite still passes, the mutant *survived* — a
precise finding about weak assertions.

| Stack | Tool | Suggested scope |
|---|---|---|
| TypeScript / Vitest | StrykerJS (`@stryker-mutator/core` + `vitest-runner` **≥10.1.1**) | `frontend/src/features/cards`, `columns`, `lib/api` first; PR diff-scoped after |
| Rust | `cargo-mutants` | `backend-rs/src/common/order_key.rs`, `rebalance.rs`, `card_filters.rs`, then changed lines |

Neither tool is installed yet. Pin Stryker ≥10.1.1: older runners do not support
Vitest 5 and can report every mutant as survived. Guard a mutation run that
reports a mutant with `coveredBy` set but `testsCompleted === 0` as a tool
failure, not a weak test.

### Workflow

1. Run mutation testing on the **diff** of a PR (all mutated lines must be killed
   or explicitly exempted with a reason), plus a nightly sweep of critical modules.
2. For each survivor, ask: would a property-based test kill it? Boundary and
   algebraic-law survivors usually yes — add the PBT, re-run, confirm the kill.
3. Document genuinely equivalent mutants (semantically identical changes) as
   exemptions. Do not chase a 100% score; review survivors instead.
4. Combine with the randomized E2E oracle: `00-analysis-summary.md` recommends
   grading `dnd-monte-carlo.spec.ts` by mutating the resolver and cache context —
   this proves the randomized oracle actually pins behavior.

Cost control: mutation testing is roughly one test run per mutant, so restrict to
changed lines on PRs and to critical modules nightly. Both tools support
concurrency.

## Fuzzing

Fuzzing generates large volumes of (often malformed) inputs and watches for
panics, hangs and sanitizer failures. It complements PBT: PBT checks logical
properties with hand-written generators; fuzzing explores weird bytes the
generators would never produce.

### KanPad targets

| Target | Fuzz input | Failure signal |
|---|---|---|
| `order_key::validate_order_key` / `key_between` | arbitrary byte strings | panic, invalid key accepted, ordering violation |
| `card_filters::escape_like_pattern` / `parse` | unicode, NUL, emoji, very long strings | panic, unescaped metacharacter |
| `validation.rs`, `ids.rs` | arbitrary strings/numbers | panic, unvalidated value reaching SQL |
| contract/serde types (`backend-rs/src/features/*/types.rs`) | arbitrary JSON-ish blobs | deserialize panic, round-trip mismatch |

Use `cargo-fuzz` with the `arbitrary` crate for structure-aware generation when
byte-level mutation wastes executions on inputs failing the first check. This
requires nightly and a **separate `fuzz/` crate** (`unsafe_code = "forbid"` in
the main crate does not apply there); put it in a nightly job, not a PR gate.
Compile with sanitizers (ASan/UBSan) so silent corruption becomes a diagnosable
failure. Persist every failing input as a regression corpus file and replay it
with a normal `cargo test` run.

## Soak / random workloads

Soak tests run a random workload long enough for accumulation bugs to appear:
heap growth, duplicated rows, render-count drift, key bloat, mount leaks.

- Frontend: extend the perf specs (`perf-drag`, `perf-scroll`, `perf-load-heap`)
  with random action sequences and assert bounded mounted rows, stable heap and
  no duplicate `[data-card-id]`. Never rely on a fixed `waitForTimeout()`.
- Backend: drive long random CRUD/move sequences against a throw-away DB and
  assert row counts, unique sort keys and rebalance triggering before the key
  length approaches `VARCHAR(255)`.
- Seed every soak run and record it; failures must be replayable.

## References

- [cargo-mutants: mutation testing vs fuzzing](https://mutants.rs/vs-fuzzing.html)
- [cargo-mutants documentation](https://mutants.rs/)
- [Diff-scoped mutation gate](https://thekevinscott.github.io/testing-conventions/reference/checks/mutation)
- [PBT + mutation combined workflow](https://www.socratopia.app/library/software-engineering-craft-en/chapter-6)
- [Rust snapshot/property/fuzz/mutation tooling](https://refpath.github.io/nuif/research/items/rust-snapshot-property-fuzz-tooling.html)
- [Advanced testing strategies (fuzzing and mutation tables)](https://andrewaltimit.github.io/Documentation/docs/testing/advanced-testing.html)
