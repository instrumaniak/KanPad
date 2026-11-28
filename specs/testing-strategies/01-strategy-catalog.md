# Strategy catalog

All strategies below share one idea: **do not enumerate expected outputs; generate
scenarios and assert properties that must hold for all of them.** The difference
is what is generated and what counts as a failure. See the [README vocabulary](./README.md#vocabulary)
for terms shared across these documents (PBT, PRNG, rAF, monte-carlo, chaos).

## The catalog

| Strategy | What is generated | Oracle | Tooling | Cost | KanPad example |
|---|---|---|---|---|---|
| **Property-based testing (PBT)** | Individual inputs (values, shapes, unicode, boundaries) | Universal invariants; failures are shrunk | `fast-check` (TS), `proptest` (Rust) | low | `key_between(a,b)` strictly between arbitrary valid keys; LIKE escaping round-trip |
| **Stateful / model-based testing** | Operation sequences against a reference model | Model state == implementation state after each step | `fast-check` model runs, `proptest` `ReferenceStateMachine` | medium–high | React Query cache vs. simple `Map<column, card[]>` model across random drags/refetches |
| **Race-scheduler testing** | Async interleavings of callbacks/requests | No lost/stale write in any interleaving | vitest fake timers + injected rAF/refetch/drop callbacks (bounded schedule matrix); `loom` is Rust-only | medium | Batched `dragOver` rAF vs. query refetch vs. `drop` |
| **Monte Carlo / randomized interaction E2E** | Seeded random user actions on the real app | API/DOM invariants, no ghosts/orphans | Playwright + deterministic PRNG | medium | Extend `dnd-monte-carlo.spec.ts` to columns, labels, checklists, notes |
| **Metamorphic testing** | Related input pairs (reversal, permutation, filter) | Relation between outputs (reversibility, monotonicity) | Playwright / vitest helpers | low | Drag A→B then B→A restores order; adding a filter never adds results |
| **Fault injection** | Failures in the environment (network, DB, storage, clock) | Consistent state and recovery | Playwright `route()`, MSW, fail-first schedules | medium | Abort the reorder PATCH at drop; inject a DB error on the first retry attempt |
| **Differential testing** | Same operations sent to two implementations | Both agree after normalizing volatile fields | Paired throw-away MySQL/MariaDB containers | medium–high | Random CRUD/move sequences agree on both engines; `sort_key` and schema are byte-identical |
| **Soak / random workload** | Long random workloads over time | No leaks, drift, duplication | Playwright + heap/render probes | medium | 200 random drags with bounded mounted rows and stable heap |
| **Mutation testing** | Small faults in *your code* | Tests must fail for each mutant | StrykerJS, `cargo-mutants` | medium, diff-scoped | No surviving mutants on lines changed in a PR |
| **Fuzzing** | Coverage-guided random/malformed bytes | No panic, hang or sanitizer failure | `cargo-fuzz`/libFuzzer, `arbitrary` (nightly + separate fuzz crate) | high | Arbitrary byte strings into `validate_order_key`/`card_filters` |
| **Migration property testing** | Fresh apply vs. upgrade from previous schema | Convergent schema/data on both engines | Throw-away DB containers | high | `0001`→`0003` upgrade equals fresh `0003`, checksums unchanged |
| **Contract-property testing** | Arbitrary valid payloads | Runtime shape + `ApiResponse`/`ApiError` conformance | `fast-check` + runtime validator (none installed yet) | medium | Generated `*.api.ts` requests/responses conform at runtime; `schema.d.ts` is types-only |
| **Visual snapshot testing** | Rendered states (themes, reduced motion, drag feedback) | Pixel/DOM consistency across runs | Storybook / Playwright screenshots | low | Blocked-drop outline and drag highlight stay consistent |
| **Test-quality review** | N/A — manual review of a test's oracle | Assertions pin observable behavior; no vacuous passes | Review checklist | low | Test files without a specific generated strategy (mutation tests production code only) |

## Choosing a strategy

```
Is the unit pure and deterministic?            -> property-based testing
Does a bug need a *sequence* of operations?    -> stateful/model-based testing
Is the bug a race between async callbacks?     -> race-scheduler testing
Is the behavior only observable through UI?    -> randomized interaction E2E
Do you know a relation but not the answer?     -> metamorphic testing
Does the bug appear when the network/DB fails? -> fault injection
Must two engines/versions agree?               -> differential testing
Do you suspect a leak over long sessions?      -> soak workload
Are you unsure whether tests assert anything?  -> mutation testing
Is the target an input-validation boundary?    -> fuzzing
Did the schema or seed data change?            -> migration property testing
```

## Tooling prerequisites (not yet installed)

None of these tools are currently dependencies: `frontend/package.json` has
Vitest but no `fast-check` or Stryker; `backend-rs/Cargo.toml` dev-dependencies
have no `proptest`, `cargo-mutants` or `cargo-fuzz`. Each task that uses one must
add and pin it deliberately.

| Tool | Prerequisite / guard |
|---|---|
| `fast-check` | Add as a frontend dev dependency; use seeded runs and log the seed. |
| `proptest` | Add as a Rust dev dependency; enable `proptest-regressions` files for shrinking artifacts. |
| StrykerJS | Pin `@stryker-mutator/core` and `vitest-runner` **≥10.1.1** — older versions do not support Vitest 5 and can report every mutant as survived. Fail a run when a mutant has `coveredBy` set but `testsCompleted === 0`. |
| `cargo-mutants` | Run diff-scoped on PRs; treat survivors as findings, not a score to chase. |
| `cargo-fuzz` | Requires nightly and a separate `fuzz/` crate; keep it as a nightly/scheduled job, not a PR gate. |

## Layering and CI cadence

1. **Every CI run:** PBT and contract-property tests (seconds), example-based unit
   tests, stateful model tests with a bounded number of commands.
2. **Every CI run / nightly:** critical randomized E2E specs with a small fixed
   iteration count; replay any seed found in CI.
3. **Nightly or weekly:** mutation testing on critical modules; full sweep
   periodically. Diff-scoped mutation on PRs keeps the gate tractable.
4. **Continuous / scheduled:** fuzzers with a corpus of previously failing
   inputs; soak runs on capacity-relevant changes.
5. **Before releases:** differential MySQL/MariaDB suites and migration
   convergence checks.

No single technique is sufficient: PBT misses cross-service mismatches, E2E
misses logical corner cases, mutation testing cannot grade code with no tests,
and fuzzing cannot judge high-level correctness. The combination is the point.

## Important pitfalls

- **The oracle problem.** Random input is cheap; correctness is not. Prefer cheap
  invariants (counts, uniqueness, set equality, round-trips, idempotence) over
  full expected outputs.
- **Vacuous passes.** A generated run that never reaches the interesting state
  proves nothing. Add a **coverage gate**: count executions of each invariant
  site and fail the run if a required invariant was never checked.
- **Shrinking and replay.** A failing generated case must be minimized (PBT
  frameworks do this automatically) and accompanied by a seed so it can be
  replayed deterministically. For E2E, log the seed and the full action history.
- **Nondeterminism in models.** Decide explicitly how a timeout/error maps into
  the model (stutter step vs. explicit error value), otherwise model-based tests
  become flaky or silently accept 100% failures. "Prophecy variables" are the
  standard fix.
- **Equivalent mutants.** Some code changes cannot be detected by any test; treat
  mutation score as a guide, review survivors, and gate on *unexplained* survivors
  on changed lines rather than chasing 100%.

## References

- [Property testing / stateful properties](https://propertesting.com/book_stateful_properties.html)
- [Proptest state machine testing](https://proptest-rs.github.io/proptest/proptest/state-machine.html)
- [fast-check advanced (model-based testing, scheduler)](https://fast-check.dev/docs/advanced/)
- [Metamorphic testing of web applications with Playwright (2025 thesis)](https://www.doria.fi/bitstream/handle/10024/192757/zahid_md_hasibul_haque.pdf?sequence=2)
- [Frontend chaos engineering (LogRocket, 2025)](https://blog.logrocket.com/catch-frontend-issues-before-users-using-chaos-engineering/)
- [Seeded browser chaos with fault injection (chaosbringer)](https://github.com/mizchi/chaosbringer)
- [Mutation testing vs. fuzzing (cargo-mutants)](https://mutants.rs/vs-fuzzing.html)
- [Advanced testing strategies: PBT, fuzzing, mutation, E2E](https://andrewaltimit.github.io/Documentation/docs/testing/advanced-testing.html)
- [A better vocabulary for testing / deterministic simulation testing](https://alperenkeles.com/posts/vocab-for-testing/)
