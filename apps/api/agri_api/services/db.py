"""Database backend: PostgreSQL when ``AGRI_DATABASE_URL`` is set, SQLite otherwise.

The rest of the API writes portable SQL — ``?`` placeholders, named columns, no
driver-specific functions — and this module absorbs the four places where the
two engines genuinely differ, so ``store.py`` and ``auth.py`` read the same:

* placeholders:      SQLite ``?``            | psycopg ``%s`` (and ``%%``)
* generated ids:     SQLite ``lastrowid``    | PostgreSQL ``RETURNING id``
* write locks:       SQLite ``BEGIN IMMEDIATE`` | ``pg_advisory_xact_lock``
* integrity errors:  two exception types, exposed as the ``INTEGRITY_ERROR`` tuple

The connection wrapper keeps the shape the call sites already use
(``execute``/``executemany``/``fetchone``/``fetchall``/``rowcount``), so a store
method does not care which engine answered it.

psycopg is imported lazily and tolerated when missing: a Pi or a laptop with no
Postgres keeps running the SQLite path with no extra dependency.
"""
from __future__ import annotations

import sqlite3
from collections.abc import Iterator, Sequence
from contextlib import contextmanager, suppress
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

try:  # pragma: no cover - exercised by whichever branch the host supports
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # no psycopg, or a half-installed one blocked by policy
    psycopg = None  # type: ignore[assignment]
    dict_row = None  # type: ignore[assignment]

SQLITE = "sqlite"
POSTGRES = "postgres"

# `except INTEGRITY_ERROR` covers both engines without importing psycopg.
INTEGRITY_ERROR: tuple[type[BaseException], ...] = (sqlite3.IntegrityError,)
if psycopg is not None:
    INTEGRITY_ERROR = INTEGRITY_ERROR + (psycopg.errors.IntegrityError,)

# One lock key for the two "read then insert" blocks in the auth service
# (first-account bootstrap and invite creation). Arbitrary but stable.
_WRITE_LOCK_KEY = 0x4_61_67_72_69  # "Agri"


def backend_for(database_url: str | None) -> str:
    return POSTGRES if (database_url or "").strip() else SQLITE


def probe(database_url: str, timeout: float = 3.0) -> str:
    """Try one connection; return ``""`` on success or a short reason on failure.

    Used at boot to decide whether PostgreSQL is actually reachable before the
    store commits to it. A laptop that has no server running keeps working on
    SQLite instead of refusing to start. The message never carries the password.
    """
    url = (database_url or "").strip()
    if not url:
        return "no AGRI_DATABASE_URL"
    if psycopg is None:
        return "psycopg is not installed"
    try:
        with psycopg.connect(normalize_dsn(url), connect_timeout=max(1, int(round(timeout)))) as raw:
            raw.execute("SELECT 1")
    except Exception as exc:  # noqa: BLE001 - any failure means "not usable now"
        message = str(exc).strip() or type(exc).__name__
        try:
            secret = urlsplit(url).password
        except ValueError:  # a DSN so malformed urlsplit itself refuses it
            secret = url
        if secret:
            message = message.replace(secret, "***")
        message = message.replace(normalize_dsn(url), "***")
        return message
    return ""


def normalize_dsn(database_url: str) -> str:
    """Make a URL libpq understands and hide it from logs.

    ``postgres://`` (Heroku/Render style) is rewritten to ``postgresql://``.
    A Prisma-only ``?schema=`` parameter is dropped, since libpq rejects keys it
    does not know and ``schema`` is fixed by the search path instead.
    """
    text = database_url.strip()
    parts = urlsplit(text)
    if parts.scheme in {"postgres", "postgresql", "postgresql+psycopg"}:
        text = urlunsplit(("postgresql",) + tuple(parts)[1:])
        parts = urlsplit(text)
    if parts.query:
        kept = [pair for pair in parts.query.split("&") if pair and not pair.lower().startswith("schema=")]
        text = urlunsplit(parts._replace(query="&".join(kept)))
    return text


def redact_dsn(database_url: str) -> str:
    """`postgresql://user:***@host:5432/db` — safe for /api/health and logs."""
    parts = urlsplit((database_url or "").strip())
    if parts.scheme not in {"postgres", "postgresql", "postgresql+psycopg"}:
        # Not a URL we recognise: a quoted value, an unresolved Railway
        # reference or a libpq keyword string. Echoing it verbatim would print
        # whatever password it holds, so say only that it is unusable.
        return "<invalid dsn>"
    if parts.password is None:
        return database_url.strip()
    user = parts.username or ""
    host = parts.hostname or ""
    port = f":{parts.port}" if parts.port else ""
    netloc = f"{user}:***@{host}{port}"
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))


def dsn_target(database_url: str) -> dict[str, Any]:
    """Host/database/sslmode for the health payload, never the password."""
    parts = urlsplit(database_url.strip())
    query = dict(pair.split("=", 1) for pair in (parts.query or "").split("&") if "=" in pair)
    return {
        "host": parts.hostname or "",
        "port": parts.port,
        "database": (parts.path or "").lstrip("/"),
        "user": parts.username or "",
        "sslmode": query.get("sslmode", "prefer"),
    }


def to_postgres_sql(sql: str, has_params: bool) -> str:
    """Translate one portable statement to psycopg's ``%s`` paramstyle.

    ``%%`` is only needed (and only valid) when parameters are sent, so the
    bare-SQL case is left untouched.
    """
    text = sql.replace("%", "%%") if has_params else sql
    return text.replace("?", "%s")


def quote_identifier(name: str, backend: str) -> str:
    """Quote a mixed-case column for PostgreSQL, which folds bare names to lowercase.

    ``airTemp`` is a real column name in the CSV, the JSON payload and the
    dashboard; unquoted PostgreSQL would store it as ``airtemp`` and the next
    read would not find it.
    """
    if backend == POSTGRES:
        return '"' + name.replace('"', '""') + '"'
    return name


def split_statements(script: str) -> list[str]:
    """Split a DDL script on top-level semicolons, ignoring `--` comments.

    The shipped schemas are plain CREATE TABLE/INDEX statements with no
    semicolons inside string literals, which is all this needs to handle.
    """
    statements: list[str] = []
    for raw in script.split(";"):
        lines = [line for line in raw.splitlines() if not line.strip().startswith("--")]
        statement = "\n".join(lines).strip()
        if statement:
            statements.append(statement)
    return statements


class Result:
    """Cursor wrapper: same five members the call sites use, both engines."""

    def __init__(self, cursor: Any, backend: str):
        self.cursor = cursor
        self.backend = backend

    def fetchone(self) -> Any:
        return self.cursor.fetchone()

    def fetchall(self) -> list[Any]:
        return list(self.cursor.fetchall())

    def __iter__(self) -> Iterator[Any]:
        return iter(self.cursor)

    @property
    def rowcount(self) -> int:
        return int(self.cursor.rowcount)

    def close(self) -> None:
        with suppress(Exception):  # closing twice must not raise
            self.cursor.close()


class Connection:
    """Portable connection: ``?`` placeholders, named rows, one commit per block."""

    def __init__(self, raw: Any, backend: str):
        self.raw = raw
        self.backend = backend

    # ------------------------------------------------------------------ queries

    def execute(self, sql: str, params: Sequence[Any] | None = None) -> Result:
        if self.backend == POSTGRES:
            return Result(self.raw.cursor().execute(to_postgres_sql(sql, params is not None), params), self.backend)
        cursor = self.raw.execute(sql, tuple(params) if params is not None else ())
        return Result(cursor, self.backend)

    def executemany(self, sql: str, rows: Sequence[Sequence[Any]]) -> Result:
        if self.backend == POSTGRES:
            cursor = self.raw.cursor()
            cursor.executemany(to_postgres_sql(sql, True), rows)
            return Result(cursor, self.backend)
        return Result(self.raw.executemany(sql, rows), self.backend)

    def insert_id(self, sql: str, params: Sequence[Any] | None = None) -> int:
        """Run an INSERT and return the generated ``id`` column.

        PostgreSQL has no ``lastrowid``; ``RETURNING id`` costs one round trip
        and works because every table this is used on has an identity ``id``.
        """
        if self.backend == POSTGRES:
            row = self.execute(f"{sql.rstrip().rstrip(';')} RETURNING id", params).fetchone()
            return int(row["id"])
        return int(self.execute(sql, params).cursor.lastrowid or 0)

    def executescript(self, script: str) -> None:
        if self.backend == POSTGRES:
            for statement in split_statements(script):
                self.raw.cursor().execute(statement)
            return
        self.raw.executescript(script)

    def lock_for_write(self) -> None:
        """Take the lock held for the rest of the transaction.

        SQLite: ``BEGIN IMMEDIATE`` fails fast instead of deadlocking later.
        PostgreSQL: an advisory xact lock, released on commit or rollback,
        which serialises exactly the blocks that read-then-insert.
        """
        if self.backend == POSTGRES:
            self.raw.cursor().execute("SELECT pg_advisory_xact_lock(%s)", (_WRITE_LOCK_KEY,))
            return
        self.raw.execute("BEGIN IMMEDIATE")


@contextmanager
def connection(db_path: Path, database_url: str = "") -> Iterator[Connection]:
    """Open one short-lived connection; commit on success, roll back on error."""
    backend = backend_for(database_url)
    if backend == POSTGRES:
        if psycopg is None:
            raise RuntimeError(
                "AGRI_DATABASE_URL is set but psycopg is unavailable. "
                "Install it with: pip install 'psycopg[binary]>=3.2'"
            )
        raw = psycopg.connect(normalize_dsn(database_url), row_factory=dict_row)  # type: ignore[misc]
        con = Connection(raw, POSTGRES)
    else:
        path = Path(db_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        raw = sqlite3.connect(path, timeout=10)
        raw.row_factory = sqlite3.Row
        raw.execute("PRAGMA journal_mode=WAL")
        raw.execute("PRAGMA busy_timeout=5000")
        con = Connection(raw, SQLITE)

    try:
        yield con
        raw.commit()
    except BaseException:
        with suppress(Exception):  # surface the original error
            raw.rollback()
        raise
    finally:
        raw.close()
