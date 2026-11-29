# Specs index

- `project-context.md` — project context
- `planning-artifacts/` — PRD, architecture, UX spec, epics, readiness reports
- `implementation-artifacts/` — per-story specs, sprint status, test summaries
- `api-rewrite-rs-specs/` — Rust backend rewrite specs (start at `00-overview.md`, `README.md`)
- `arch-hardening-specs/` — scalability/reliability/performance/ops hardening + collaboration design (start at `00-overview.md`, `README.md`; tasks T011–T042)
- `mcp/` — agent integration: MCP server in `backend-rs`, per-user scoped API keys, tool surface (start at `README.md`, `00-overview.md`; task IDs assigned by taskpad at authoring time — symbolic `3a-1…3b-7` today; collab wave T031–T042 already authored)
- `containerization-specs/` — reusable Docker/container strategy for dev, CI parity, test DBs, e2e, perf/gungraun baselines, and load (start at `README.md`, `00-overview.md`; design/reference only — implementation tracked in `specs/tasks/`)
- `security/` — security review + remediation
- `testing-strategies/` — generated-input / invariant-driven testing catalog, playbooks and reproducible (disposable) SQLite analysis (start at `README.md`)
- `tasks/` — taskpad task specs (T001–T055) and `status.yaml`
