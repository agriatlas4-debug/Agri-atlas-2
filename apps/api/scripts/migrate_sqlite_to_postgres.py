#!/usr/bin/env python3
"""Copy an existing SQLite database into the PostgreSQL database.

Run it once, after the API is configured with ``AGRI_DATABASE_URL``:

    python apps/api/scripts/migrate_sqlite_to_postgres.py \
        --sqlite apps/api/data/agri-atlas.db \
        --database-url "$AGRI_DATABASE_URL"

What it does:

* creates the PostgreSQL schema (same DDL the API runs at boot),
* copies every table, keeping primary keys so ``auth_accounts.user_id`` and
  ``auth_invites.created_by`` still point at the right rows,
* skips rows that already exist, so a second run after a failed copy is safe,
* moves identity sequences past the copied ids, so the next insert does not
  collide with a planted key,
* compares row counts and exits non-zero when they disagree.

Readings are keyed by ``(greenhouse, ts)`` — the same pair ingest uses to stay
idempotent — because that table has no unique constraint to conflict on.

The SQLite file is only read, never written. Pass ``--dry-run`` to report what
would be copied without touching PostgreSQL.
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import sqlite3
import sys
from pathlib import Path
from typing import Any

API_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API_ROOT))

from agri_api.services import db  # noqa: E402

# Copy order matters: users before auth_accounts (user_id), auth_accounts
# before auth_invites (created_by) and auth_sessions (account_id).
TABLES = [
    "settings",
    "app_config",
    "stock_items",
    "users",
    "auth_accounts",
    "auth_invites",
    "auth_sessions",
    "alerts",
    "inspections",
    "actuator_overrides",
    "rule_profiles",
    "sms_recipients",
    "sms_messages",
    "email_recipients",
    "email_messages",
    "vision_frames",
    "vision_training_images",
]

# Tables whose id column is an identity column in PostgreSQL.
IDENTITY_TABLES = [
    "stock_items",
    "users",
    "auth_accounts",
    "auth_invites",
    "alerts",
    "inspections",
    "sms_recipients",
    "sms_messages",
    "email_recipients",
    "email_messages",
    "vision_frames",
    "vision_training_images",
]


def quote(name: str) -> str:
    return db.quote_identifier(name, db.POSTGRES)


def read_sqlite(path: Path, table: str) -> tuple[list[str], list[sqlite3.Row]]:
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    try:
        exists = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)
        ).fetchone()
        if not exists:
            return [], []
        rows = con.execute(f"SELECT * FROM {table}").fetchall()  # noqa: S608 - table name is a constant
        columns = list(rows[0].keys()) if rows else [c[1] for c in con.execute(f"PRAGMA table_info({table})")]
        return columns, rows
    finally:
        con.close()


def copy_table(con: db.Connection, table: str, columns: list[str], rows: list[Any]) -> int:
    if not rows:
        return 0
    sql = (
        f"INSERT INTO {quote(table)} ({', '.join(quote(c) for c in columns)}) "
        f"VALUES ({', '.join('?' * len(columns))}) ON CONFLICT DO NOTHING"
    )
    con.executemany(sql, [tuple(row) for row in rows])
    return len(rows)


def copy_readings(con: db.Connection, rows: list[Any], columns: list[str]) -> int:
    if not rows:
        return 0
    existing = {
        (row["greenhouse"], row["ts"])
        for row in con.execute("SELECT greenhouse, ts FROM readings").fetchall()
    }
    missing = [tuple(row) for row in rows if (row["greenhouse"], row["ts"]) not in existing]
    if not missing:
        return 0
    sql = (
        f"INSERT INTO {quote('readings')} ({', '.join(quote(c) for c in columns)}) "
        f"VALUES ({', '.join('?' * len(columns))})"
    )
    con.executemany(sql, missing)
    return len(missing)


def reset_identity(con: db.Connection, table: str) -> None:
    """Point the identity sequence at MAX(id) + 1 so new rows do not collide."""
    con.execute(
        "SELECT setval(pg_get_serial_sequence(?, 'id'), "
        f"(SELECT COALESCE(MAX(id), 0) + 1 FROM {quote(table)}), false)",
        (quote(table),),
    )


def count_rows(con: db.Connection, table: str) -> int:
    return int(con.execute(f"SELECT COUNT(*) AS count FROM {quote(table)}").fetchone()["count"])


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Copy the SQLite database into PostgreSQL.")
    parser.add_argument("--sqlite", type=Path, default=API_ROOT / "data" / "agri-atlas.db")
    parser.add_argument("--database-url", default=os.environ.get("AGRI_DATABASE_URL", ""))
    parser.add_argument("--dry-run", action="store_true", help="report what would be copied, write nothing")
    parser.add_argument("--skip-readings", action="store_true", help="leave sensor history behind")
    args = parser.parse_args(argv)

    if not args.sqlite.exists():
        print(f"error: no SQLite database at {args.sqlite}", file=sys.stderr)
        return 2
    if not args.database_url.strip():
        print("error: pass --database-url or set AGRI_DATABASE_URL", file=sys.stderr)
        return 2

    source: dict[str, tuple[list[str], list[Any]]] = {}
    for table in TABLES + ["readings"]:
        columns, rows = read_sqlite(args.sqlite, table)
        source[table] = (columns, rows)
        print(f"  read {table:20s} {len(rows):>7d} rows")

    if args.dry_run:
        print(f"dry run: {db.redact_dsn(args.database_url)} untouched")
        return 0

    if db.psycopg is None:
        print("error: psycopg is not installed (pip install 'psycopg[binary]>=3.2')", file=sys.stderr)
        return 2

    from agri_api.services.store import Store

    # Same DDL the API runs at boot, so the schema cannot drift from the app.
    Store(args.sqlite, dt.date.today(), database_url=args.database_url).migrate()

    copied: dict[str, int] = {}
    with db.connection(args.sqlite, args.database_url) as con:
        for table in TABLES:
            columns, rows = source[table]
            copied[table] = copy_table(con, table, columns, rows)
        if not args.skip_readings:
            columns, rows = source["readings"]
            copied["readings"] = copy_readings(con, rows, columns)
        for table in IDENTITY_TABLES:
            reset_identity(con, table)

    print(f"\ncopied into {db.redact_dsn(args.database_url)}")
    mismatched = []
    with db.connection(args.sqlite, args.database_url) as con:
        for table in TABLES + ([] if args.skip_readings else ["readings"]):
            target = count_rows(con, table)
            origin = len(source[table][1])
            state = "ok" if target >= origin else "MISMATCH"
            if target < origin:
                mismatched.append(table)
            print(f"  {table:20s} source {origin:>7d}  postgres {target:>7d}  {state}")

    if mismatched:
        print(f"\nwarning: fewer rows in PostgreSQL for: {', '.join(mismatched)}", file=sys.stderr)
        return 1
    print("\ndone: row counts match")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
