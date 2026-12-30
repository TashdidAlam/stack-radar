"""The database connection, the tables, and the read-only user of the api."""

import os
from pathlib import Path

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from common.config import FACT_NAMES

SCHEMA = Path(__file__).with_name("schema.sql")
# Tables that came later, with the table that shows they are there.
UPGRADES = [
    ("discussions", Path(__file__).with_name("discussions.sql")),
    ("incidents", Path(__file__).with_name("step5.sql")),
    ("fixes", Path(__file__).with_name("fixes.sql")),
]
MIGRATE_LOCK = 4201


def connect(**options) -> psycopg.Connection:
    """A connection in autocommit mode. Use conn.transaction() for more."""
    options.setdefault("connect_timeout", 5)
    return psycopg.connect(
        os.environ["DATABASE_URL"],
        autocommit=True,
        row_factory=dict_row,
        options="-c timezone=UTC",
        **options,
    )


def prepare(conn: psycopg.Connection, sources: dict) -> None:
    """Create what is missing. Several services can do this at the same time."""
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(%s)", [MIGRATE_LOCK])
        for table, script in [("items", SCHEMA), *UPGRADES]:
            if conn.execute("SELECT to_regclass(%s) AS t", [table]).fetchone()["t"] is None:
                conn.execute(script.read_text(encoding="utf-8"))
        _reader(conn, os.environ["API_DB_PASSWORD"])
        _sources(conn, sources)


def _reader(conn: psycopg.Connection, password: str) -> None:
    exists = conn.execute("SELECT 1 FROM pg_roles WHERE rolname = 'radar_api'").fetchone()
    verb = sql.SQL("ALTER" if exists else "CREATE")
    conn.execute(sql.SQL("{} ROLE radar_api LOGIN PASSWORD {}").format(verb, sql.Literal(password)))
    conn.execute("GRANT SELECT ON ALL TABLES IN SCHEMA public TO radar_api")


def _sources(conn: psycopg.Connection, sources: dict) -> None:
    rows = [(f["id"], f["name"], "news", f["topic"]) for f in sources["news"]]
    rows += [(f["id"], f["name"], "community", None) for f in sources.get("community", [])]
    rows += [(f["id"], f["name"], "status", None) for f in sources.get("status", [])]
    rows += [(key, name, "facts", None) for key, name in FACT_NAMES.items()]
    for row in rows:
        conn.execute(
            """INSERT INTO sources (id, name, kind, topic) VALUES (%s, %s, %s, %s)
               ON CONFLICT (id) DO UPDATE
               SET name = excluded.name, kind = excluded.kind, topic = excluded.topic,
                   active = true""",
            row,
        )
    conn.execute(
        "UPDATE sources SET active = false WHERE NOT id = ANY(%s)", [[row[0] for row in rows]]
    )


def record(conn: psycopg.Connection, source_id: str, failure: str | None) -> None:
    """How the last attempt to read a source ended."""
    conn.execute(
        """UPDATE sources SET last_attempt_at = now(), failure = %(failure)s,
               state = CASE WHEN %(failure)s::text IS NULL THEN 'ok' ELSE 'failed' END,
               last_success_at = CASE WHEN %(failure)s::text IS NULL THEN now()
                                      ELSE last_success_at END
           WHERE id = %(id)s""",
        {"id": source_id, "failure": failure},
    )
