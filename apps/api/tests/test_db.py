"""The PostgreSQL shim, tested without a PostgreSQL server.

The pieces that can go wrong are string rewriting, DSN handling and the
`RETURNING id` / advisory-lock replacements, so they are exercised directly
against a fake DBAPI connection that behaves like psycopg's cursor. The live
engine suite is `test_postgres_live.py`, which only runs when
`AGRI_TEST_DATABASE_URL` points at a disposable database.
"""
from __future__ import annotations

import datetime as dt
import re
import sqlite3
from typing import Any

import pytest

from agri_api.services import db
from agri_api.services.store import SCHEMA, SCHEMA_POSTGRES, Store

# --------------------------------------------------------------------- rewriting


def test_placeholders_become_percent_s_when_params_are_sent():
    assert db.to_postgres_sql("SELECT * FROM t WHERE a = ? AND b = ?", True) == (
        "SELECT * FROM t WHERE a = %s AND b = %s"
    )


def test_bare_sql_is_left_alone():
    assert db.to_postgres_sql("SELECT 1 FROM t", False) == "SELECT 1 FROM t"


def test_literal_percent_is_escaped_only_with_params():
    sql = "SELECT '100%' AS p FROM t WHERE a = ?"
    assert db.to_postgres_sql(sql, True) == "SELECT '100%%' AS p FROM t WHERE a = %s"
    assert db.to_postgres_sql("SELECT '100%' AS p", False) == "SELECT '100%' AS p"


def test_identifiers_are_quoted_for_postgres_and_left_bare_for_sqlite():
    assert db.quote_identifier("airTemp", db.POSTGRES) == '"airTemp"'
    assert db.quote_identifier("airTemp", db.SQLITE) == "airTemp"
    assert db.quote_identifier('we"ird', db.POSTGRES) == '"we""ird"'


# --------------------------------------------------------------------------- DSNs


def test_heroku_style_scheme_is_rewritten():
    assert db.normalize_dsn("postgres://u:p@h:5432/agri") == "postgresql://u:p@h:5432/agri"


def test_sqlalchemy_scheme_is_rewritten():
    assert db.normalize_dsn("postgresql+psycopg://u:p@h/agri") == "postgresql://u:p@h/agri"


def test_prisma_only_schema_param_is_dropped_but_sslmode_survives():
    normalised = db.normalize_dsn("postgresql://u:p@h/agri?schema=public&sslmode=require")
    assert normalised == "postgresql://u:p@h/agri?sslmode=require"


def test_redact_hides_the_password():
    assert db.redact_dsn("postgresql://agri:s3cret@db.example:5432/agri") == (
        "postgresql://agri:***@db.example:5432/agri"
    )
    assert db.redact_dsn("postgresql://agri@db.example/agri") == "postgresql://agri@db.example/agri"


def test_dsn_target_reports_host_database_and_ssl():
    target = db.dsn_target("postgresql://agri:pw@db.example:6543/agri?sslmode=require")
    assert target == {"host": "db.example", "port": 6543, "database": "agri", "user": "agri", "sslmode": "require"}


def test_backend_selection():
    assert db.backend_for("") == db.SQLITE
    assert db.backend_for("   ") == db.SQLITE
    assert db.backend_for("postgresql://h/agri") == db.POSTGRES


# --------------------------------------------------------------------- fallback

# Nothing listens on port 1, so a connection attempt is refused immediately.
UNREACHABLE = "postgresql://agri:s3cret@127.0.0.1:1/agri"


def test_unreachable_postgres_falls_back_to_sqlite(tmp_path):
    store = Store(tmp_path / "fallback.db", dt.date(2026, 8, 10), database_url=UNREACHABLE)
    assert store.backend == db.SQLITE
    store.migrate()  # the SQLite schema still has to exist
    info = store.describe()
    assert info["backend"] == db.SQLITE
    assert info["requested"] == db.POSTGRES
    assert info["fallback_reason"]
    assert "s3cret" not in info["fallback_reason"]


def test_fallback_can_be_switched_off_for_hosted_deploys(tmp_path):
    store = Store(tmp_path / "strict.db", dt.date(2026, 8, 10), database_url=UNREACHABLE, allow_fallback=False)
    assert store.backend == db.POSTGRES
    assert store.describe()["backend"] == db.POSTGRES


def test_a_working_database_url_stays_on_postgres(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "probe", lambda url, timeout=3.0: "")
    store = Store(tmp_path / "live.db", dt.date(2026, 8, 10), database_url=UNREACHABLE)
    assert store.backend == db.POSTGRES
    assert store.fallback_reason == ""
    assert "fallback_reason" not in store.describe()


def test_no_database_url_never_probes(tmp_path, monkeypatch):
    def boom(url, timeout=3.0):
        raise AssertionError("probe must not run when AGRI_DATABASE_URL is empty")

    monkeypatch.setattr(db, "probe", boom)
    info = Store(tmp_path / "local.db", dt.date(2026, 8, 10)).describe()
    assert info["backend"] == db.SQLITE
    assert "fallback_reason" not in info


def test_unparseable_dsn_is_never_echoed():
    """A quoted or unresolved reference may still hold a password: do not print it."""
    assert db.redact_dsn('"${{Postgres.DATABASE_URL}}"') == "<invalid dsn>"
    assert db.redact_dsn("postgresql://agri:pw@db/agri") == "postgresql://agri:***@db/agri"


# ------------------------------------------------------------------------ schema


def _columns(script: str) -> dict[str, list[str]]:
    """Table -> column names, from the DDL as written.

    Both schemas may pack several columns on one line (SQLite does, for
    readings), so the body is split on commas and only the leading identifier
    of each piece is kept.
    """
    tables: dict[str, list[str]] = {}
    for block in re.finditer(r"CREATE TABLE IF NOT EXISTS (\w+) \((.*?)\n\);", script, re.S):
        name, body = block.group(1), block.group(2)
        columns: list[str] = []
        for line in body.splitlines():
            text = line.strip()
            if not text or text.startswith("--"):
                continue
            for piece in text.split(","):
                token = piece.strip().split()[0].strip('"') if piece.strip() else ""
                if not token or token.upper() in {"PRIMARY", "UNIQUE", "FOREIGN", "CHECK", "CONSTRAINT"}:
                    continue
                columns.append(token)
        tables[name] = columns
    return tables


def test_both_schemas_define_the_same_tables_and_columns():
    """Drift guard: a column added to one engine and not the other is a data bug."""
    sqlite_tables = _columns(SCHEMA)
    postgres_tables = _columns(SCHEMA_POSTGRES)
    assert set(sqlite_tables) == set(postgres_tables)
    for name, columns in sqlite_tables.items():
        assert postgres_tables[name] == columns, f"column mismatch in {name}"


def test_both_schemas_create_the_same_indexes():
    def indexes(script: str) -> set[str]:
        return set(re.findall(r"CREATE (?:UNIQUE )?INDEX IF NOT EXISTS (\w+)", script))

    assert indexes(SCHEMA) == indexes(SCHEMA_POSTGRES)


def test_split_statements_drops_comments_and_blank_fragments():
    script = "CREATE TABLE a (x INT);\n-- a note\nCREATE TABLE b (y INT);\n"
    assert db.split_statements(script) == ["CREATE TABLE a (x INT)", "CREATE TABLE b (y INT)"]


def test_split_statements_covers_every_statement_in_the_postgres_schema():
    statements = db.split_statements(SCHEMA_POSTGRES)
    assert len(statements) == SCHEMA_POSTGRES.count(";")
    assert all(statement.strip() for statement in statements)


# ------------------------------------------------------------- fake psycopg cursor


class FakeCursor:
    def __init__(self, log: list[tuple[str, Any]]):
        self.log = log
        self.rowcount = 0
        self.lastrowid = None
        self._rows: list[Any] = []

    def execute(self, sql: str, params: Any = None) -> FakeCursor:
        self.log.append((sql, params))
        if "RETURNING id" in sql:
            self._rows = [{"id": 7}]
        elif "COUNT(*)" in sql:
            self._rows = [{"count": 3}]
        else:
            self._rows = []
            self.rowcount = 1
        return self

    def executemany(self, sql: str, rows: Any) -> FakeCursor:
        self.log.append((sql, rows))
        self.rowcount = len(rows)
        return self

    def fetchone(self) -> Any:
        return self._rows[0] if self._rows else None

    def fetchall(self) -> list[Any]:
        return list(self._rows)

    def close(self) -> None:
        pass


class FakeConnection:
    def __init__(self) -> None:
        self.log: list[tuple[str, Any]] = []
        self.commits = 0
        self.rollbacks = 0

    def cursor(self) -> FakeCursor:
        return FakeCursor(self.log)

    def commit(self) -> None:
        self.commits += 1

    def rollback(self) -> None:
        self.rollbacks += 1

    def close(self) -> None:
        pass


def test_postgres_connection_translates_and_returns_named_rows():
    raw = FakeConnection()
    con = db.Connection(raw, db.POSTGRES)
    con.execute("SELECT COUNT(*) AS count FROM readings")
    sql, _ = raw.log[-1]
    assert sql == "SELECT COUNT(*) AS count FROM readings"
    assert con.execute("SELECT 1").fetchone() is None


def test_postgres_insert_id_uses_returning():
    raw = FakeConnection()
    con = db.Connection(raw, db.POSTGRES)
    new_id = con.insert_id("INSERT INTO users (name) VALUES (?)", ("Aline",))
    sql, params = raw.log[-1]
    assert new_id == 7
    assert sql == "INSERT INTO users (name) VALUES (%s) RETURNING id"
    assert params == ("Aline",)


def test_postgres_lock_for_write_uses_an_advisory_xact_lock():
    raw = FakeConnection()
    db.Connection(raw, db.POSTGRES).lock_for_write()
    sql, _ = raw.log[-1]
    assert "pg_advisory_xact_lock" in sql


def test_postgres_executescript_runs_one_statement_at_a_time():
    raw = FakeConnection()
    db.Connection(raw, db.POSTGRES).executescript("CREATE TABLE a (x INT);\nCREATE TABLE b (y INT);")
    assert [sql for sql, _ in raw.log] == ["CREATE TABLE a (x INT)", "CREATE TABLE b (y INT)"]


def test_sqlite_insert_id_and_lock_for_write():
    raw = sqlite3.connect(":memory:")
    raw.row_factory = sqlite3.Row
    con = db.Connection(raw, db.SQLITE)
    con.execute("CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)")
    con.lock_for_write()  # BEGIN IMMEDIATE, first statement in the transaction
    assert con.insert_id("INSERT INTO t (name) VALUES (?)", ("x",)) == 1
    assert con.insert_id("INSERT INTO t (name) VALUES (?)", ("y",)) == 2
    raw.close()


def test_sqlite_readings_keep_camel_case_column_names():
    """The quoted-name rule only applies to PostgreSQL; SQLite must not see quotes."""
    raw = sqlite3.connect(":memory:")
    raw.row_factory = sqlite3.Row
    con = db.Connection(raw, db.SQLITE)
    con.execute("CREATE TABLE readings (ts TEXT, airTemp REAL)")
    con.execute("INSERT INTO readings (ts, airTemp) VALUES (?, ?)", ("2026-08-10 09:00:00", 18.5))
    row = con.execute("SELECT * FROM readings").fetchone()
    assert row["airTemp"] == 18.5
    raw.close()


def test_sqlite_connection_commits_on_success(tmp_path):
    path = tmp_path / "commit.db"
    with db.connection(path, "") as con:
        con.execute("CREATE TABLE t (x INT)")
        con.execute("INSERT INTO t (x) VALUES (?)", (1,))
    with db.connection(path, "") as con:
        assert con.execute("SELECT COUNT(*) AS count FROM t").fetchone()["count"] == 1


def test_sqlite_connection_rolls_back_on_error(tmp_path):
    path = tmp_path / "rollback.db"
    with db.connection(path, "") as con:
        con.execute("CREATE TABLE t (x INT)")
    with pytest.raises(ValueError), db.connection(path, "") as con:
        con.execute("INSERT INTO t (x) VALUES (?)", (1,))
        raise ValueError("boom")
    with db.connection(path, "") as con:
        assert con.execute("SELECT COUNT(*) AS count FROM t").fetchone()["count"] == 0


def test_missing_psycopg_explains_how_to_install_it(monkeypatch, tmp_path):
    monkeypatch.setattr(db, "psycopg", None)
    with pytest.raises(RuntimeError, match="psycopg"), db.connection(tmp_path / "unused.db", "postgresql://h/db"):
        pass
