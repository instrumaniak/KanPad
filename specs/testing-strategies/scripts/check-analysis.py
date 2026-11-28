#!/usr/bin/env python3
"""Validate the disposable analysis DB and generated summary.

  python3 specs/testing-strategies/scripts/check-analysis.py \
    --repo . --db /tmp/opencode/kanpad-testing-analysis/analysis.sqlite \
    --summary specs/testing-strategies/00-analysis-summary.md
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
import subprocess
from pathlib import Path

CATEGORIES = {"source", "test", "config", "doc-spec", "fixture", "asset"}
TEST_KINDS = {
    None,
    "unit",
    "integration",
    "e2e",
    "storybook",
    "snapshot",
    "perf",
    "contract",
    "migration",
    "differential",
    "harness",
    "fixture",
}
PRIORITIES = {"P0", "P1", "P2"}
EFFORTS = {"S", "M", "L"}
ORACLE_TYPES = {"example", "invariant", "monte-carlo", "differential", "snapshot"}
FRAMEWORKS = {"vitest", "playwright", "storybook", "rust_test", "node_test", "fixture", "snapshot_fixture"}
CATCH_ALL_RULES = {"catch-all", "catch-all-test"}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", default=".")
    parser.add_argument("--db", default="/tmp/opencode/kanpad-testing-analysis/analysis.sqlite")
    parser.add_argument("--summary", default="specs/testing-strategies/00-analysis-summary.md")
    parser.add_argument("--inputs", default="specs/testing-strategies/scripts/analysis-inputs.json")
    args = parser.parse_args()

    repo = Path(args.repo).resolve()
    errors: list[str] = []
    db_path = Path(args.db)
    if not db_path.exists():
        raise SystemExit(f"DB missing: {db_path} (run build-analysis-db.py first)")
    db = sqlite3.connect(db_path)

    raw = subprocess.check_output(["git", "-C", str(repo), "ls-files", "-z"])
    tracked = {p.decode("utf-8") for p in raw.split(b"\0") if p}
    db_paths = {r[0] for r in db.execute("SELECT path FROM files")}
    if db_paths != tracked:
        errors.append(
            f"file inventory mismatch: missing={sorted(tracked - db_paths)[:5]} "
            f"extra={sorted(db_paths - tracked)[:5]}"
        )

    meta_total = int(db.execute("SELECT value FROM meta WHERE key='total_tracked_files'").fetchone()[0])
    if meta_total != len(tracked):
        errors.append(f"meta total {meta_total} != git ls-files {len(tracked)}")

    for path, category, kind in db.execute("SELECT path, category, test_kind FROM files"):
        if category not in CATEGORIES:
            errors.append(f"bad category {category!r} on {path}")
        if kind not in TEST_KINDS:
            errors.append(f"bad test_kind {kind!r} on {path}")
        if category == "test" and kind is None:
            errors.append(f"test file without kind: {path}")

    valid_strategies = {r[0] for r in db.execute("SELECT name FROM strategies")}
    uncovered: list[str] = []
    for path, category in db.execute("SELECT path, category FROM files"):
        if category not in {"source", "test"}:
            continue
        recs = list(
            db.execute("SELECT strategy, priority, effort FROM recommendations WHERE path=?", (path,))
        )
        if not recs:
            uncovered.append(path)
        for strategy, priority, effort in recs:
            if strategy not in valid_strategies:
                errors.append(f"unknown strategy {strategy!r} on {path}")
            if priority not in PRIORITIES:
                errors.append(f"bad priority {priority!r} on {path}")
            if effort not in EFFORTS:
                errors.append(f"bad effort {effort!r} on {path}")
    if uncovered:
        errors.append(f"{len(uncovered)} source/test files lack recommendations: {uncovered[:5]}")

    for path, file_path, embedded_in, oracle, framework in db.execute(
        "SELECT path, file_path, embedded_in, oracle_type, framework FROM test_files"
    ):
        if file_path not in db_paths:
            errors.append(f"test_files.file_path not tracked: {file_path} ({path})")
        if embedded_in is not None and embedded_in not in db_paths:
            errors.append(f"embedded_in not tracked: {embedded_in} ({path})")
        if oracle not in ORACLE_TYPES:
            errors.append(f"bad oracle_type {oracle!r} on {path}")
        if framework not in FRAMEWORKS:
            errors.append(f"bad framework {framework!r} on {path}")

    seeded = db.execute("SELECT COUNT(*) FROM test_files WHERE seeded=1").fetchone()[0]
    if seeded == 0:
        errors.append("no seeded randomized test registered")

    findings = db.execute("SELECT COUNT(*) FROM findings").fetchone()[0]
    if findings == 0:
        errors.append("no findings rows generated")

    inputs = json.loads((repo / args.inputs).read_text(encoding="utf-8"))
    for path in inputs.get("overrides", {}):
        # Newly created artifacts are untracked until committed; they are still
        # valid override targets as long as they exist on disk.
        if path not in tracked and not (repo / path).exists():
            errors.append(f"override path does not exist: {path}")

    rule_ids = {r["id"] for r in inputs.get("recommendation_rules", [])}
    used_rules = {r[0] for r in db.execute("SELECT DISTINCT rule_id FROM recommendations")}
    unused = sorted(rule_ids - used_rules - CATCH_ALL_RULES)
    if unused:
        errors.append(f"recommendation rules matched no files: {unused}")
    misplaced = [
        r[0]
        for r in db.execute(
            "SELECT path FROM recommendations WHERE strategy='mutation-testing' "
            "AND target_category='test'"
        )
    ]
    if misplaced:
        errors.append(f"mutation-testing applied to test files: {misplaced[:5]}")

    def get_meta(key: str) -> str | None:
        row = db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return row[0] if row else None

    inputs_hash = hashlib.sha256((repo / args.inputs).read_bytes()).hexdigest()
    if get_meta("inputs_sha256") != inputs_hash:
        errors.append("DB was built from different analysis-inputs.json (rebuild required)")
    if get_meta("summary_inputs_sha256") != inputs_hash:
        errors.append("summary was generated from a DB built with different inputs")

    summary = Path(args.summary)
    if not summary.exists():
        errors.append(f"summary missing: {summary}")
    else:
        text = summary.read_text(encoding="utf-8")
        if "Generated file" not in text or "Ranked first wave" not in text:
            errors.append("summary does not look like generated output")
        if hashlib.sha256(text.encode("utf-8")).hexdigest() != get_meta("summary_sha256"):
            errors.append("summary is stale or hand-edited (regenerate from the current DB)")

    db.close()
    if errors:
        print(f"FAIL ({len(errors)} problems)")
        for e in errors:
            print(f"  - {e}")
        raise SystemExit(1)
    print("PASS: inventory, labels, recommendations, tests and summary reconcile")


if __name__ == "__main__":
    main()
