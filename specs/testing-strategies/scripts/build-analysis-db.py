#!/usr/bin/env python3
"""Build the disposable SQLite analysis DB from git-tracked files.

Everything committed is deterministic input (this script + analysis-inputs.json);
the DB itself is intentionally NOT committed. Regenerate with:

  python3 specs/testing-strategies/scripts/build-analysis-db.py \
    --repo . --out /tmp/opencode/kanpad-testing-analysis/analysis.sqlite
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sqlite3
import subprocess
from pathlib import Path

ROOT_DOCS = {
    "README.md",
    "AGENTS.md",
    "CONTRACT-CHANGES.md",
    "BACKEND-RS-ORCHESTRATION.md",
}
CONFIG_NAMES = {
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "tsconfig.app.json",
    "tsconfig.node.json",
    "components.json",
    "playwright.config.ts",
    "vite.config.ts",
    "vitest.config.ts",
    "eslint.config.js",
    "biome.json",
    ".prettierrc",
    ".gitignore",
    ".gitattributes",
    ".dockerignore",
    ".env.example",
    ".htaccess",
    ".taskpad",
    "compose.yaml",
    "compose.load.yaml",
    "Cargo.toml",
    "Cargo.lock",
}
CONFIG_EXTS = {".yaml", ".yml", ".toml", ".json", ".lock", ".conf", ".webmanifest"}
ASSET_EXTS = {".png", ".svg", ".ico", ".jpg", ".jpeg", ".webp"}
CODE_EXTS = {
    ".ts", ".tsx", ".js", ".mjs", ".jsx", ".rs", ".css", ".html", ".sql", ".py", ".sh",
}

STRATEGIES = [
    (
        "property-based-testing",
        "Generate arbitrary inputs and assert universal invariants with shrinking.",
        "Pure functions, parsers, boundaries, algebraic laws",
        "fast-check (TS), proptest (Rust), Hypothesis (Python)",
        "low",
        "https://propertesting.com/book_stateful_properties.html",
    ),
    (
        "stateful-model-based",
        "Drive generated operation sequences against a reference model; compare after each step.",
        "Caches, reorder logic, CRUD APIs, multi-step protocols",
        "fast-check model runs, proptest ReferenceStateMachine",
        "medium-high",
        "https://proptest-rs.github.io/proptest/proptest/state-machine.html",
    ),
    (
        "race-scheduler",
        "Deterministically explore async interleavings of callbacks and requests.",
        "rAF batches, refetch collisions, optimistic updates",
        "vitest fake timers + injected callbacks (bounded schedule matrix); loom is Rust-only",
        "medium",
        "https://fast-check.dev/docs/advanced/",
    ),
    (
        "randomized-interaction-e2e",
        "Seeded random user-action sequences with invariant oracles (Monte Carlo style).",
        "Critical UI flows with complex state (DnD, multi-entity editing)",
        "Playwright + deterministic PRNG + replay seed",
        "medium",
        "https://github.com/mizchi/chaosbringer",
    ),
    (
        "metamorphic-testing",
        "Assert relations between outputs of related inputs rather than fixed oracles.",
        "Reversibility, idempotence, monotonicity, filter invariance",
        "Playwright / vitest relation helpers",
        "low",
        "https://www.doria.fi/bitstream/handle/10024/192757/zahid_md_hasibul_haque.pdf?sequence=2",
    ),
    (
        "fault-injection",
        "Inject deterministic failures (500/429/abort/latency, DB errors, storage loss).",
        "Optimistic UI, retries, transactions, degraded-network behavior",
        "Playwright route(), MSW, fail-first schedules, Toxiproxy",
        "medium",
        "https://blog.logrocket.com/catch-frontend-issues-before-users-using-chaos-engineering/",
    ),
    (
        "differential-testing",
        "Run the same generated operations against two implementations and compare.",
        "MySQL vs MariaDB parity, old vs new library behavior",
        "paired throw-away DB containers",
        "medium-high",
        "https://andrewaltimit.github.io/Documentation/docs/testing/advanced-testing.html",
    ),
    (
        "soak-random-workload",
        "Prolonged random workload checking for leaks, drift and duplication.",
        "Virtualized lists, perf budgets, long-lived sessions",
        "Playwright + heap/render-count probes",
        "medium",
        "https://andrewaltimit.github.io/Documentation/docs/testing/advanced-testing.html",
    ),
    (
        "mutation-testing",
        "Insert small code faults and verify the test suite detects each one.",
        "Grading assertion quality on changed or critical lines",
        "StrykerJS, cargo-mutants",
        "medium (diff-scoped)",
        "https://mutants.rs/vs-fuzzing.html",
    ),
    (
        "fuzzing",
        "Coverage-guided random inputs looking for panics, hangs and sanitizer failures.",
        "Input validation, parsers, codecs, sort-key validation",
        "cargo-fuzz/libFuzzer, arbitrary (nightly + separate fuzz crate)",
        "high (new crate + nightly)",
        "https://refpath.github.io/nuif/research/items/rust-snapshot-property-fuzz-tooling.html",
    ),
    (
        "migration-property",
        "Prove fresh-apply and upgrade paths converge on both supported DB engines.",
        "SQL migrations and seed fixtures",
        "throw-away MySQL/MariaDB containers, checksum comparison",
        "high",
        "https://andrewaltimit.github.io/Documentation/docs/testing/advanced-testing.html",
    ),
    (
        "contract-property",
        "Generate valid payloads and assert schema/error-contract conformance.",
        "Shared TypeScript/Rust API types",
        "fast-check + shared zod/OpenAPI schema",
        "medium",
        "https://andrewaltimit.github.io/Documentation/docs/testing/advanced-testing.html",
    ),
    (
        "visual-snapshot",
        "Snapshot rendered states where CSS is the behavior under test.",
        "Drag highlight, blocked outline, reduced motion, themes",
        "Storybook / Playwright screenshots",
        "low",
        "https://polla.dev/frontend-book/slides/16-testing-resilient-interfaces/",
    ),
    (
        "test-quality-review",
        "Manually review a test's oracle for vacuity and assertion strength; mutation testing applies to production code only.",
        "Test files without a specific generated-strategy recommendation",
        "code review checklist",
        "low",
        "https://thekevinscott.github.io/testing-conventions/reference/checks/mutation",
    ),
]


def first_domain(path: str) -> str:
    parts = path.split("/")
    if "features" in parts:
        i = parts.index("features")
        if i + 1 < len(parts):
            return parts[i + 1]
    if "common" in parts:
        return "common"
    if "migrations" in parts:
        return "db"
    if parts and parts[0] in {"specs", "docs"}:
        return parts[1] if len(parts) > 1 else parts[0]
    if parts and parts[0] == "frontend" and len(parts) > 2 and parts[1] == "e2e":
        name = parts[2]
        if "monte-carlo" in name or "drag" in name:
            return "dnd"
        if name.startswith("perf-"):
            return "perf"
        return "e2e"
    if "components" in parts:
        return "ui" if "ui" in parts else "components"
    if "lessons" in parts:
        return "lessons"
    if parts and parts[0] == "scripts":
        return "tooling"
    return "root"


def first_layer(path: str) -> str:
    if path.startswith("frontend/"):
        return "frontend"
    if path.startswith("backend-rs/"):
        return "backend"
    if path.startswith("scripts/") or path.startswith(".github/") or path.startswith("compose"):
        return "infra"
    if path.startswith("specs/") or path.startswith("docs/"):
        return "docs"
    if path in ROOT_DOCS:
        return "docs"
    return "shared"


def backend_test_kind(path: str) -> str:
    name = Path(path).name
    if "migrate" in name or "sort_key_migration" in name:
        return "migration"
    if name in {"golden.rs", "openapi_snapshot.rs"}:
        return "snapshot"
    if name in {"sql_portability.rs", "collation.rs", "sort_key_ordering.rs"}:
        return "differential"
    if name in {"helpers.rs", "wire.rs"} or path == "backend-rs/tests/api.rs":
        return "harness"
    return "integration"


def classify(path: str, overrides: dict) -> dict:
    if path in overrides:
        o = overrides[path]
        return {
            "category": o.get("category", "source"),
            "layer": o.get("layer", first_layer(path)),
            "domain": o.get("domain", first_domain(path)),
            "test_kind": o.get("test_kind"),
            "notes": o.get("notes", ""),
        }

    category = "source"
    test_kind = None
    notes = ""

    if path.startswith("specs/") or path.startswith("docs/") or path in ROOT_DOCS or path.endswith(".md"):
        category = "doc-spec"
    elif Path(path).suffix.lower() in ASSET_EXTS:
        category = "asset"
    elif re.match(r"^frontend/e2e/.*\.spec\.ts$", path):
        category = "test"
        test_kind = "perf" if Path(path).name.startswith("perf-") else "e2e"
    elif re.search(r"\.integration\.test\.tsx?$", path):
        category = "test"
        test_kind = "integration"
    elif re.search(r"\.test\.tsx?$", path) or re.search(r"\.test\.mjs$", path):
        category = "test"
        test_kind = "unit"
    elif re.search(r"\.stories\.tsx$", path):
        category = "test"
        test_kind = "storybook"
    elif path == "frontend/src/test-setup.ts":
        category = "test"
        test_kind = "harness"
    elif path.startswith("frontend/src/mocks/"):
        category = "test"
        test_kind = "fixture"
    elif path.startswith("frontend/e2e/") and path.endswith(".ts"):
        category = "test"
        test_kind = "harness"
    elif path.startswith("backend-rs/tests/") and not path.endswith(".md"):
        category = "test"
        if "/fixtures/" in path:
            test_kind = "fixture"
        elif "/golden/" in path:
            test_kind = "snapshot"
        elif path.endswith(".rs"):
            test_kind = backend_test_kind(path)
        else:
            test_kind = "fixture"
    elif (
        Path(path).name in CONFIG_NAMES
        or Path(path).suffix.lower() in CONFIG_EXTS
        or path.startswith(".github/")
        or Path(path).name.startswith("Dockerfile")
    ):
        category = "config"
    elif Path(path).suffix.lower() in CODE_EXTS:
        category = "source"
    else:
        category = "config"

    return {
        "category": category,
        "layer": first_layer(path),
        "domain": first_domain(path),
        "test_kind": test_kind,
        "notes": notes,
    }


def framework_for(path: str, test_kind: str | None) -> str | None:
    if test_kind is None:
        return None
    if test_kind == "storybook":
        return "storybook"
    if path.startswith("frontend/e2e/"):
        return "playwright"
    if path.startswith("backend-rs/") and not path.endswith(".rs"):
        return "snapshot_fixture" if test_kind == "snapshot" else "fixture"
    if path.startswith("backend-rs/") or path.endswith(".rs"):
        return "rust_test"
    if path.endswith(".mjs"):
        return "node_test"
    return "vitest"


TEST_ATTR_RE = re.compile(r"#\[(?:test|tokio::test|sqlx::test(?:\([^)]*\))?)\]")


def strip_code_noise(text: str) -> str:
    """Remove string literals and line comments before counting attributes."""
    text = re.sub(r'"(?:[^"\\]|\\.)*"', '""', text)
    return re.sub(r"//[^\n]*", "", text)


def test_attribute_count(text: str) -> int:
    return len(TEST_ATTR_RE.findall(strip_code_noise(text)))


def embedded_unit_test(text: str) -> bool:
    return "#[cfg(test)]" in text or test_attribute_count(text) > 0


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", default=".")
    parser.add_argument(
        "--out", default="/tmp/opencode/kanpad-testing-analysis/analysis.sqlite"
    )
    parser.add_argument(
        "--inputs", default="specs/testing-strategies/scripts/analysis-inputs.json"
    )
    args = parser.parse_args()

    repo = Path(args.repo).resolve()
    inputs = json.loads((repo / args.inputs).read_text(encoding="utf-8"))
    overrides = inputs.get("overrides", {})
    rules = inputs.get("recommendation_rules", [])

    raw = subprocess.check_output(["git", "-C", str(repo), "ls-files", "-z"])
    paths = sorted(p.decode("utf-8") for p in raw.split(b"\0") if p)

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    # Build into a temp file so a failed rebuild never destroys the last good DB.
    tmp = out.with_name(out.name + ".tmp")
    if tmp.exists():
        tmp.unlink()
    db = sqlite3.connect(tmp)
    db.executescript(
        """
        PRAGMA foreign_keys = ON;
        CREATE TABLE files (
          path TEXT PRIMARY KEY,
          category TEXT NOT NULL,
          layer TEXT NOT NULL,
          domain TEXT NOT NULL,
          test_kind TEXT,
          notes TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE test_files (
          path TEXT PRIMARY KEY,
          file_path TEXT NOT NULL,
          kind TEXT NOT NULL,
          framework TEXT NOT NULL,
          embedded_in TEXT,
          oracle_type TEXT NOT NULL,
          seeded INTEGER NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE strategies (
          name TEXT PRIMARY KEY,
          description TEXT NOT NULL,
          best_for TEXT NOT NULL,
          tool TEXT NOT NULL,
          cost TEXT NOT NULL,
          reference TEXT NOT NULL
        );
        CREATE TABLE recommendations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          path TEXT NOT NULL,
          target_category TEXT NOT NULL,
          strategy TEXT NOT NULL,
          priority TEXT NOT NULL,
          invariant TEXT NOT NULL,
          rationale TEXT NOT NULL,
          effort TEXT NOT NULL,
          task_group TEXT NOT NULL,
          rule_id TEXT NOT NULL,
          UNIQUE(path, strategy)
        );
        CREATE TABLE findings (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          query TEXT NOT NULL,
          result_summary TEXT NOT NULL
        );
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE INDEX idx_files_cat ON files(category);
        CREATE INDEX idx_files_kind ON files(test_kind);
        CREATE INDEX idx_rec_strategy ON recommendations(strategy);
        CREATE INDEX idx_rec_priority ON recommendations(priority);
        CREATE INDEX idx_tests_kind ON test_files(kind);
        """
    )

    classified: dict[str, dict] = {}
    for path in paths:
        info = classify(path, overrides)
        classified[path] = info
        db.execute(
            "INSERT INTO files(path,category,layer,domain,test_kind,notes) VALUES(?,?,?,?,?,?)",
            (path, info["category"], info["layer"], info["domain"], info["test_kind"], info["notes"]),
        )

    db.executemany("INSERT INTO strategies VALUES(?,?,?,?,?,?)", STRATEGIES)

    # Recommendations are attached to source and test code only.
    for path in sorted(paths):
        info = classified[path]
        if info["category"] not in {"source", "test"}:
            continue
        seen: set[str] = set()
        for rule in rules:
            targets = rule.get("targets")
            if targets and info["category"] not in targets:
                continue
            if not re.search(rule["pattern"], path):
                continue
            for rec in rule["recs"]:
                strategy = rec["s"]
                if strategy in seen:
                    continue
                seen.add(strategy)
                db.execute(
                    "INSERT INTO recommendations(path,target_category,strategy,priority,invariant,"
                    "rationale,effort,task_group,rule_id) VALUES(?,?,?,?,?,?,?,?,?)",
                    (
                        path,
                        info["category"],
                        strategy,
                        rec["p"],
                        rec["i"],
                        rec["r"],
                        rec["e"],
                        rec["g"],
                        rule["id"],
                    ),
                )

    # Explicit test files + embedded Rust unit tests.
    for path in sorted(paths):
        info = classified[path]
        if info["category"] != "test" or info["test_kind"] is None:
            continue
        recs = [
            row[0]
            for row in db.execute(
                "SELECT strategy FROM recommendations WHERE path = ?", (path,)
            )
        ]
        kind = info["test_kind"]
        oracle = "example"
        if "monte-carlo" in path or "monte" in info["notes"].lower():
            oracle = "monte-carlo"
        elif kind in {"snapshot", "storybook"}:
            oracle = "snapshot"
        elif kind == "differential":
            oracle = "differential"
        elif any(r in {"property-based-testing", "stateful-model-based"} for r in recs):
            oracle = "invariant"
        db.execute(
            "INSERT INTO test_files(path,file_path,kind,framework,embedded_in,oracle_type,seeded,notes) "
            "VALUES(?,?,?,?,NULL,?,?,?)",
            (
                path,
                path,
                info["test_kind"],
                framework_for(path, info["test_kind"]),
                oracle,
                1 if oracle == "monte-carlo" else 0,
                info["notes"],
            ),
        )

    for path in sorted(paths):
        if not path.endswith(".rs") or classified[path]["category"] != "source":
            continue
        text = (repo / path).read_text(encoding="utf-8", errors="replace")
        if not embedded_unit_test(text):
            continue
        count = test_attribute_count(text)
        recs = [
            row[0]
            for row in db.execute(
                "SELECT strategy FROM recommendations WHERE path = ?", (path,)
            )
        ]
        oracle = (
            "invariant"
            if any(r in {"property-based-testing", "stateful-model-based"} for r in recs)
            else "example"
        )
        db.execute(
            "INSERT INTO test_files(path,file_path,kind,framework,embedded_in,oracle_type,seeded,notes) "
            "VALUES(?,?,?,?,?,?,0,?)",
            (
                f"{path}::unit",
                path,
                "unit",
                "rust_test",
                path,
                oracle,
                f"Embedded #[cfg(test)] module with {count} test attributes",
            ),
        )

    inputs_bytes = (repo / args.inputs).read_bytes()
    db.execute("INSERT INTO meta VALUES('source', 'git ls-files')")
    db.execute("INSERT INTO meta VALUES('inputs_version', ?)", (str(inputs.get("version", 1)),))
    db.execute("INSERT INTO meta VALUES('inputs_sha256', ?)", (hashlib.sha256(inputs_bytes).hexdigest(),))
    db.execute("INSERT INTO meta VALUES('total_tracked_files', ?)", (str(len(paths)),))
    db.commit()
    db.close()
    os.replace(tmp, out)
    print(f"wrote {out}: {len(paths)} files")


if __name__ == "__main__":
    main()
