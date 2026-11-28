# Randomized E2E playbook (Monte Carlo style)

The reference implementation is `frontend/e2e/dnd-monte-carlo.spec.ts`: 10
columns × 50 cards, a deterministic PRNG, 20 random same/cross-column drags and
API + DOM invariants after each drag. This playbook generalizes that pattern.

## When to use it

Use randomized E2E when **the bug class is an interaction sequence** and the
behavior is only observable in the assembled app (cache + DOM + API + browser
sensors). Keyboard focus recovery, ghost cards, virtualization pinning and
optimistic-update drift all fit. Pure logic should be tested cheaper with PBT
instead.

## Recipe

Follow TDD: write the failing property/assertion first and record the red output
before adding the generator; the generated run must then prove the fix.

1. **Make randomness reproducible.** Implement a tiny seeded PRNG (or use a
   library with a fixed seed) and log the seed plus the generated action history
   at the start of the run. Never use `Math.random()`. The same seed must produce
   the same action order.
2. **Generate actions from a small grammar.** Define typed actions
   (`drag`, `move-all`, `add-column`, `toggle-label`, `archive`) with generators
   for their parameters. Use preconditions so invalid actions are skipped
   deterministically rather than failing randomly. Do not model "undo" as a
   reversible operation here — the toast undo in this app re-creates entities
   with new ids.
3. **Prove the action engaged.** An E2E "drag" that never started satisfies every
   post-condition vacuously. Assert the drag overlay/preview exists before
   `mouse.up()`. If it did not engage, either retry with a different target or
   explicitly skip and count the skip — never let it pass silently.
4. **Use an invariant oracle, not a fixed expected output.** After each step
   assert against the API (authoritative) and the DOM (user-visible):
   - entity count matches;
   - no duplicate ids across columns;
   - source/target placement agrees between API and DOM;
   - no dimmed leftovers, orphan overlay previews or ghosts;
   - persistence via a *different* API call or a DB query (project rule).
5. **Add coverage gates only for reachable states.** Count how many times each
   interesting invariant site was reached (cross-column drag, filtered drag,
   empty target, clamped no-op). The current 10×50 unfiltered fixture cannot
   reach `unloaded-tail` or filtered branches, so first add a >100-card column
   and a filter-active board and record skip counts; then fail the run if a
   required case never occurred.
6. **Respect project E2E conventions.** Create boards/columns/cards through API
   calls, not UI clicks. No `waitForTimeout()`; use `waitForLoadState('networkidle')`,
   element assertions or `waitForSelector()`. `playwright.config.ts` defaults to
   `workers: 4`, so run stateful DB-backed specs explicitly with
   `npm run test:e2e -- --workers=1 <spec.ts>`, or give each spec its own account.
7. **Keep it bounded.** 20–50 iterations with a fixed seed keeps runtime stable.
   Put larger sweeps in a nightly soak job with a distinct seed list.

## Failure workflow

- The test prints the seed, iteration index and full action history on failure.
- The seed reproduces the *action order*, not the whole world: also log mounted
  row ids and a DB/storage-state snapshot so the replay starts from the same
  initial state. Overlay timing and virtualized mounting can otherwise diverge.
- PBT frameworks call this *shrinking*; for E2E, replay progressively shorter
  prefixes from the same initial state until the failure disappears, then report
  the minimal prefix.
- Add the minimized seed/sequence as a deterministic regression test **and** keep
  the randomized test.

## Metamorphic relations to layer on top

Metamorphic testing needs no expected output — only a relation that must hold
between two runs:

| Relation | Example |
|---|---|
| Reversibility (reorder only) | Drag A→B then B→A ⇒ original order; undo-toast recreates entities with new ids, so normalize ids if comparing |
| Idempotence | Repeat the same move PATCH ⇒ identical state |
| Permutation invariance | Reorder API requests differently ⇒ same final board |
| Monotonicity | Adding a title filter never adds cards |
| Commutativity (where valid) | Toggling two independent labels ⇒ same labels set |
| Round-trip | Serialize → deserialize ⇒ original entity |

These are cheap E2E additions and are much less brittle than hard-coded DOM
text after a sequence of operations.

## Existing coverage and next extensions

| Area | Status | Next randomized spec |
|---|---|---|
| Card DnD (mouse, same/cross column) | seeded Monte Carlo exists | add filter-active and >100-card fixtures, then coverage gates; randomize keyboard sequences (currently in `virtualization.spec.ts` / unit tests) |
| Columns (create/rename/reorder/delete) | fixed E2E only | random column CRUD + reorder with conservation invariant |
| Labels / tags / checklists / notes | fixed E2E only | random attach/detach sequences, no orphan rows |
| Board pagination / infinite scroll | fixed E2E only | random scroll + insert sequences, stable order, no duplicates |
| Search / filters | fixed E2E only | metamorphic monotonicity + random filter combinations |

## References

- [Stateful properties tutorial](https://propertesting.com/book_stateful_properties.html)
- [Metamorphic testing with Playwright (2025)](https://www.doria.fi/bitstream/handle/10024/192757/zahid_md_hasibul_haque.pdf?sequence=2)
- [Seeded browser chaos and replay](https://github.com/mizchi/chaosbringer)
