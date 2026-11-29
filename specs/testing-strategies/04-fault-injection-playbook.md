# Fault-injection playbook

Goal: verify that KanPad stays consistent when its dependencies fail, not just
when they answer correctly. The analysis assigns **3 P0** fault-injection
recommendations (the `cards`/`auth` store pilot and `tx_retry.rs`) and **57 P1**
(the remaining stores, routes, sort-key rebalance, frontend API clients and E2E
flows). See the [README vocabulary](./README.md#vocabulary) for MSW/CDP terms.

## Fault layers

| Layer | Where to inject | What it simulates | KanPad example |
|---|---|---|---|
| Network (browser) | Playwright `page.route()` / MSW `handlers.ts` | 500, 429 + `Retry-After`, abort, latency, partial body | Abort the reorder PATCH at drop; assert no ghost card and convergence to API state |
| Runtime (browser) | `page.addInitScript()` / context monkey-patches | `fetch` rejects, never settles, body JSON rejects, clock skew, storage wipe | Wipe `localStorage` mid-flow; assert session handling recovers |
| Page lifecycle | CDP CPU throttle, reload, navigation mid-action | Slow devices, refreshes during optimistic writes | Reload after a cache write but before the PATCH settles |
| Server / DB | Test harness hooks, fail-first schedules | DB error, deadlock, timeout, unique-constraint collision | Inject a failure between rebalance park and final write |
| Environment | Throw-away containers | MySQL vs MariaDB, disk/memory pressure | Run the same sequence on both engines with tmpfs DB storage |

**Important:** a fault injected with `page.route()` never reaches the server, so
it cannot validate server-side telemetry or DB state. For server-side paths, use
the backend harness (or run both layers together).

## Deterministic schedules beat probabilities

Random "30% of requests fail" is useful for discovery but bad for CI. Use a
decision table per fault:

```
schedule: { decisions: ["inject", "pass", "pass"] }   // fail the first call, pass the retry
```

This guarantees the retry path is exercised, keeps seeds stable and turns the
scenario into a repeatable assertion. Only use probability-based faults in
nightly chaos sweeps.

## Test patterns

Follow TDD: write the failing consistency assertion first. Backend fault tests
must follow the harness rules in `backend-rs/tests/README.md` (explicit imports,
`wire::bind_blackbox()`, per-test SQL scoping, no hand-edited `_sqlx_migrations`).

### Frontend optimistic UI

1. Start a drag (verify the overlay engaged), then release with `mouse.up()`.
2. Intercept `PATCH /api/v1/cards/:id/move` (match method **and** URL so injected
   faults do not hit refetch GETs) and `abort` or return 500 — the mutation is
   issued at drop via `anchorMove.mutateAsync`, not mid-drag.
3. Assert the UI converges to the authoritative state: no duplicate
   `[data-card-id]`, no dimmed source, the card is where the API says it is.
4. Verify persistence with a *different* GET/DB call, then retry with a scheduled
   successful response and assert exactly one PATCH and the correct final order.

### 429 / throttling

Return 429 with `Retry-After` on the first request; assert the UI shows a neutral
message (no raw error), does not duplicate the mutation and recovers after the
scheduled success. Verify final state with a second API call or DB query.
Extend `drag-drop-context.test.tsx`'s blocked-drop feedback assertions to this
path.

### Transaction / retry (backend)

`backend-rs/tests/api/tx_retry.rs` already uses counted MyISAM-backed
`BEFORE INSERT/DELETE` triggers to implement fail-first schedules — extend that
existing infrastructure rather than starting from scratch. `errors.rs` covers
problem+json shapes. Invariants:

- exactly one row after the retry sequence;
- no partially committed child rows (checklist items, labels);
- ownership and uniqueness constraints still hold;
- persistence verified via a separate API call or DB query.

### Sort-key rebalance

On a throw-away tmpfs DB, inject a failure after the temporary-key ("park")
phase of a two-phase rewrite. Because parking happens inside the caller's
transaction, the whole transaction must roll back — original keys untouched and
still unique — and a second run must converge. There is no externally visible
"recoverable parked state" to assert.

### Migration faults

Run an interrupted migration against a throw-away DB, then resume; assert the
checksum is unchanged and the resulting schema/data matches a clean apply. Both
MySQL 8.4 and MariaDB 11.4 must be covered.

## Safety rules

- Fault experiments run **locally or in throw-away test environments only**, never
  against production data.
- Use isolated DB containers with tmpfs storage (per `AGENTS.md`) so injected
  failures cannot corrupt developer or CI state.
- Define the expected outcome and rollback path before enabling a fault; keep
  faults behind a test-only configuration flag.
- Never use `waitForTimeout()` to wait out a fault; wait on the specific response,
  assertion or element state.

## References

- [Frontend chaos engineering: failure scenarios and safety](https://blog.logrocket.com/catch-frontend-issues-before-users-using-chaos-engineering/)
- [Seeded fault injection, deterministic fault schedules and fault layers](https://github.com/mizchi/chaosbringer)
- [Testing resilient interfaces (fault injection, error boundaries)](https://polla.dev/frontend-book/slides/16-testing-resilient-interfaces/)
- [Simulation testing with fault injection](https://stevana.github.io/simulation_testing_using_state_machines.html)
