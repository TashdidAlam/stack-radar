"""3a-16: three copies of matcher on one queue, one of them killed."""

import os
import signal
import subprocess
import sys
import time
from pathlib import Path

from common import db
from matcher.queue import process_one

SERVICES = Path(__file__).parents[1]
GROUPS = 250  # by CVE and by headline in turn, 4 items each
NATO = "alfa bravo charlie delta echo foxtrot golf hotel india juliett".split()


def name(n: int, part: str) -> str:
    """A word that only group n has."""
    return part + "".join(NATO[int(digit)] for digit in f"{n:03d}")


def group(n: int) -> list[tuple[str, str]]:
    """(source, headline) of the 4 items of one story."""
    if n % 2 == 0:
        cve = f"CVE-2026-{10000 + n}"
        return [(s, f"Report {i} of {name(n, 'site')} about {cve}") for i, s in enumerate("abca")]
    base = " ".join(name(n, part) for part in ("maker", "gadget", "market", "city", "plan"))
    return [("a", base), ("b", base + " today"), ("c", "Now " + base), ("d", base + " again")]


def pending(conn) -> int:
    query = "SELECT count(*) AS n FROM items WHERE pending_since IS NOT NULL"
    return conn.execute(query).fetchone()["n"]


def start(label: str):
    return subprocess.Popen(
        [sys.executable, "-m", "matcher"],
        cwd=SERVICES,
        env=os.environ | {"PGAPPNAME": label},
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def test_three_copies_and_one_is_killed(sources, conn, put):
    sources.feeds("a", "b", "c", "d")
    # The copy "victim" hangs on its 20th item, holding it.
    conn.execute("CREATE SEQUENCE victim_items")
    conn.execute(
        """CREATE FUNCTION hang() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
             IF current_setting('application_name') = 'victim'
                AND nextval('victim_items') = 20 THEN PERFORM pg_sleep(3); END IF;
             RETURN NEW; END $$"""
    )
    conn.execute(
        """CREATE TRIGGER hang BEFORE UPDATE OF story_id ON items
           FOR EACH ROW EXECUTE FUNCTION hang()"""
    )
    items = [item for n in range(GROUPS) for item in group(n)]  # a group stands together
    assert len(items) == 1000
    for source, headline in items:
        assert put(source, headline) == 1
    for source, headline in items[::5]:  # some arrive twice
        assert put(source, headline, date=...) in (0, 1)
    assert pending(conn) == 1000

    copies = {label: start(label) for label in ("victim", "second", "third")}
    try:
        for _ in range(600):
            hanging = conn.execute(
                """SELECT 1 FROM pg_stat_activity
                   WHERE application_name = 'victim' AND wait_event = 'PgSleep'"""
            ).fetchone()
            if hanging:
                break
            time.sleep(0.05)
        assert hanging, "the victim never held an item"
        held = conn.execute(
            """SELECT count(*) AS n FROM items WHERE pending_since IS NOT NULL AND id NOT IN
               (SELECT id FROM items WHERE pending_since IS NOT NULL FOR UPDATE SKIP LOCKED)"""
        ).fetchone()["n"]
        assert held >= 1
        assert pending(conn) > 100
        copies["victim"].send_signal(signal.SIGKILL)
        for _ in range(1200):
            if pending(conn) == 0:
                break
            time.sleep(0.1)
        assert pending(conn) == 0
        assert copies["second"].poll() is None and copies["third"].poll() is None
    finally:
        for copy in copies.values():
            copy.kill()
            copy.wait()

    rows = conn.execute("SELECT source_id, headline, story_id FROM items").fetchall()
    assert len(rows) == 1000
    found: dict = {}
    for row in rows:
        found.setdefault(row["story_id"], set()).add((row["source_id"], row["headline"]))
    assert len(found) == GROUPS
    assert sorted(map(sorted, found.values())) == sorted(sorted(group(n)) for n in range(GROUPS))


def test_an_item_held_by_another_copy_is_skipped(conn, put, known_tools):
    put("a", "Held by another copy")
    put("a", "Free to take")
    with db.connect() as other, other.transaction():
        other.execute("SELECT * FROM items WHERE headline = 'Held by another copy' FOR UPDATE")
        conn.execute("SET statement_timeout = '2s'")
        assert process_one(conn, known_tools) is True
        assert process_one(conn, known_tools) is False
    rows = conn.execute("SELECT headline FROM items WHERE pending_since IS NULL").fetchall()
    assert [row["headline"] for row in rows] == ["Free to take"]
