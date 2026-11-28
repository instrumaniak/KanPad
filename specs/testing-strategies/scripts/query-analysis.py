#!/usr/bin/env python3
"""Query the disposable analysis DB and regenerate 00-analysis-summary.md.

  python3 specs/testing-strategies/scripts/query-analysis.py \
    --db /tmp/opencode/kanpad-testing-analysis/analysis.sqlite \
    --out specs/testing-strategies/00-analysis-summary.md
"""

from __future__ import annotations

import argparse
import hashlib
import sqlite3
from pathlib import Path

HEADER = """# Test strategy analysis summary

> **Generated file — do not edit by hand.** Regenerate with
> `python3 specs/testing-strategies/scripts/query-analysis.py --db <db> --out specs/testing-strategies/00-analysis-summary.md`.
> The SQLite DB is disposable and is not committed; `scripts/analysis-inputs.json`
> is the durable source of truth for manual labels and recommendations.

"""


def rows(db: sqlite3.Connection, sql: str, params: tuple = ()) -> list[tuple]:
    return list(db.execute(sql, params))


def cell(value: object) -> str:
    return "" if value is None else str(value).replace("|", "\\|")


def table(headers: list[str], data: list[tuple]) -> str:
    out = ["| " + " | ".join(cell(h) for h in headers) + " |", "|" + "|".join(["---"] * len(headers)) + "|"]
    for row in data:
        out.append("| " + " | ".join(cell(v) for v in row) + " |")
    return "\n".join(out) + "\n"


def bullet_list(values: list[str]) -> str:
    body = "\n".join(f"- `{v}`" for v in values) if values else "- none"
    return body + "\n\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="/tmp/opencode/kanpad-testing-analysis/analysis.sqlite")
    parser.add_argument("--out", default="specs/testing-strategies/00-analysis-summary.md")
    args = parser.parse_args()

    if not Path(args.db).exists():
        raise SystemExit(f"DB missing: {args.db} (run build-analysis-db.py first)")
    db = sqlite3.connect(args.db)
    db.execute("PRAGMA foreign_keys = ON")
    sections: list[str] = [HEADER]

    total = rows(db, "SELECT COUNT(*) FROM files")[0][0]
    sections.append(f"## Inventory\n\n{total} git-tracked files were classified.\n\n")
    sections.append(
        table(
            ["category", "files"],
            rows(db, "SELECT category, COUNT(*) FROM files GROUP BY category ORDER BY category"),
        )
    )
    sections.append(
        "\nBy layer:\n\n"
        + table(
            ["layer", "files"],
            rows(db, "SELECT layer, COUNT(*) FROM files GROUP BY layer ORDER BY layer"),
        )
    )
    sections.append(
        "\nLargest domains:\n\n"
        + table(
            ["domain", "files"],
            rows(
                db,
                "SELECT domain, COUNT(*) AS n FROM files GROUP BY domain ORDER BY n DESC, domain LIMIT 15",
            ),
        )
    )

    sections.append("## Test code inventory\n\n")
    kind_rows: list[tuple] = []
    for kind, in rows(db, "SELECT DISTINCT kind FROM test_files ORDER BY kind"):
        count = rows(db, "SELECT COUNT(*) FROM test_files WHERE kind=?", (kind,))[0][0]
        frameworks = sorted(
            {r[0] for r in rows(db, "SELECT DISTINCT framework FROM test_files WHERE kind=?", (kind,))}
        )
        kind_rows.append((kind, count, ",".join(frameworks)))
    sections.append(table(["kind", "files", "frameworks"], kind_rows))
    sections.append(
        "\nAssigned oracle intent / determinism (inferred from test kind and recommendations, "
        "not parsed from test bodies):\n\n"
        + table(
            ["oracle_type", "seeded", "files"],
            rows(
                db,
                "SELECT oracle_type, CASE seeded WHEN 1 THEN 'yes' ELSE 'no' END, COUNT(*) "
                "FROM test_files GROUP BY oracle_type, seeded ORDER BY oracle_type, seeded",
            ),
        )
    )

    sections.append("## Recommendations by strategy\n\n")
    sections.append(
        table(
            ["strategy", "total", "P0", "P1", "P2"],
            rows(
                db,
                "SELECT strategy, COUNT(*), "
                "SUM(priority='P0'), SUM(priority='P1'), SUM(priority='P2') "
                "FROM recommendations GROUP BY strategy ORDER BY COUNT(*) DESC, strategy",
            ),
        )
    )
    sections.append(
        "\nBy task group (proposed implementation batches):\n\n"
        + table(
            ["task_group", "P0", "P1", "P2", "files"],
            rows(
                db,
                "SELECT task_group, SUM(priority='P0'), SUM(priority='P1'), SUM(priority='P2'), "
                "COUNT(DISTINCT path) FROM recommendations GROUP BY task_group "
                "ORDER BY SUM(priority='P0') DESC, task_group",
            ),
        )
    )

    p0 = rows(
        db,
        "SELECT path, strategy, invariant FROM recommendations WHERE priority='P0' "
        "ORDER BY task_group, path, strategy",
    )
    sections.append(f"## P0 recommendations ({len(p0)})\n\n")
    sections.append(table(["path", "strategy", "invariant"], p0))

    uncovered = [
        r[0]
        for r in rows(
            db,
            "SELECT f.path FROM files f WHERE f.category IN ('source','test') "
            "AND NOT EXISTS (SELECT 1 FROM recommendations r WHERE r.path=f.path "
            "AND r.rule_id NOT IN ('catch-all','catch-all-test')) ORDER BY f.path",
        )
    ]
    sections.append(
        f"## Specific-strategy coverage gaps ({len(uncovered)} source/test files with only a catch-all recommendation)\n\n"
    )
    sections.append(bullet_list(uncovered))

    seeded = [r[0] for r in rows(db, "SELECT path FROM test_files WHERE seeded=1 ORDER BY path")]
    sections.append("## Existing randomized / seeded tests\n\n")
    sections.append(bullet_list(seeded))

    sections.append("## Ranked first wave for a fault-tolerant product\n\n")
    sections.append(
        "1. **DND-STATEFUL (P0)** — DOM-node conservation and cache-vs-model tests at the\n"
        "   `drag-drop-context.tsx` provider layer, with a bounded rAF/refetch/drop interleaving\n"
        "   matrix. This is the layer where the T054 ghost-card bug actually occurred.\n"
        "2. **ORDER-KEYS (P0)** — `proptest` between-bounds laws for `order_key.rs` and a\n"
        "   DB-backed state machine for `rebalance.rs` on tmpfs containers; corrupted sort keys\n"
        "   silently reorder every board.\n"
        "3. **DB-DIFFERENTIAL + FAULT-BACKEND (P0, pilot)** — paired MySQL/MariaDB random operation\n"
        "   sequences on `cards` and `auth` stores, plus the existing fail-first retry schedule in\n"
        "   `tx_retry.rs`; roll out to other stores at P1 after the pilot.\n"
        "4. **DND-INVARIANTS (P1)** — cheap PBT/metamorphic laws for the unchanged pure\n"
        "   `drop-resolver.ts` / `drag-over-cache.ts`; do not treat these as the ghost-bug guard.\n"
        "5. **FAULT-E2E + METAMORPHIC (P1)** — inject 500/429/abort/latency at drop into mutating\n"
        "   E2E flows and add reorder-reversibility/filter-monotonicity relations; extend the\n"
        "   Monte Carlo oracle with dedicated >100-card and filter-active fixtures before gating.\n"
        "6. **MUTATION (P1/P2)** — diff-scoped Stryker (≥10.1.1 for Vitest 5) and cargo-mutants on\n"
        "   production lines; review test assertions directly (mutation does not mutate tests).\n"
        "7. **SOAK / FUZZ / MIGRATION (P1–P2)** — long random workloads, validation-boundary fuzzing\n"
        "   (nightly crate) and fresh-vs-upgrade migration convergence on both engines.\n"
    )

    # Persist the queries behind the headline numbers as findings rows.
    db.execute("DELETE FROM findings")
    findings = [
        (
            "SELECT category, COUNT(*) FROM files GROUP BY category",
            ", ".join(f"{c}={n}" for c, n in rows(db, "SELECT category, COUNT(*) FROM files GROUP BY category ORDER BY category")),
        ),
        (
            "SELECT kind, COUNT(*) FROM test_files GROUP BY kind",
            ", ".join(f"{k}={n}" for k, n in rows(db, "SELECT kind, COUNT(*) FROM test_files GROUP BY kind ORDER BY kind")),
        ),
        (
            "SELECT strategy, COUNT(*) FROM recommendations WHERE priority='P0' GROUP BY strategy",
            ", ".join(
                f"{s}={n}"
                for s, n in rows(
                    db,
                    "SELECT strategy, COUNT(*) FROM recommendations WHERE priority='P0' "
                    "GROUP BY strategy ORDER BY COUNT(*) DESC, strategy",
                )
            ),
        ),
        (
            "SELECT f.path FROM files f WHERE category IN ('source','test') AND NOT EXISTS "
            "(SELECT 1 FROM recommendations r WHERE r.path=f.path AND r.rule_id NOT IN "
            "('catch-all','catch-all-test'))",
            f"{len(uncovered)} source/test files have only a catch-all recommendation",
        ),
        (
            "SELECT path FROM test_files WHERE seeded=1",
            ", ".join(seeded) if seeded else "no seeded randomized tests",
        ),
    ]
    db.executemany("INSERT INTO findings(query,result_summary) VALUES(?,?)", findings)
    db.commit()

    sections.append("## Findings (queries stored in the DB)\n\n")
    sections.append(table(["query", "result"], findings))

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    content = "\n".join(sections)
    out.write_text(content, encoding="utf-8")
    db.execute(
        "INSERT INTO meta(key,value) VALUES('summary_sha256',?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (hashlib.sha256(content.encode("utf-8")).hexdigest(),),
    )
    db.execute(
        "INSERT INTO meta(key,value) VALUES('summary_inputs_sha256',?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (
            rows(db, "SELECT value FROM meta WHERE key='inputs_sha256'")[0][0],
        ),
    )
    db.commit()
    db.close()
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
