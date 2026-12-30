"""3a-16 and 4-4: three copies of matcher on one queue, one of them killed."""

import os
import signal
import subprocess
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

from common import db
from matcher.queue import process_one, rematch

SERVICES = Path(__file__).parents[1]
GROUPS = 2500  # by CVE and by headline in turn, 4 items each
NATO = "alfa bravo charlie delta echo foxtrot golf hotel india juliett".split()


def name(n: int, part: str) -> str:
    """A word that only group n has."""
    return part + "".join(NATO[int(digit)] for digit in f"{n:04d}")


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


def start(label: str, log: Path):
    with log.open("wb") as out:
        return subprocess.Popen(
            [sys.executable, "-m", "matcher"],
            cwd=SERVICES,
            env=os.environ | {"PGAPPNAME": label},
            stdout=out,
            stderr=subprocess.STDOUT,
        )


def wait_for(condition, seconds: float, what: str):
    deadline = time.monotonic() + seconds
    while not (result := condition()):
        assert time.monotonic() < deadline, f"after {seconds} s still not: {what}"
        time.sleep(0.05)
    return result


def test_three_copies_and_one_is_killed(sources, conn, put, tmp_path):
    sources.feeds("a", "b", "c", "d")
    # The copy "victim" hangs on its 500th item, holding it.
    conn.execute("CREATE SEQUENCE victim_items")
    conn.execute(
        """CREATE FUNCTION hang() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
             IF current_setting('application_name') = 'victim'
                AND nextval('victim_items') = 500 THEN PERFORM pg_sleep(3); END IF;
             RETURN NEW; END $$"""
    )
    conn.execute(
        """CREATE TRIGGER hang BEFORE UPDATE OF story_id ON items
           FOR EACH ROW EXECUTE FUNCTION hang()"""
    )
    items = [item for n in range(GROUPS) for item in group(n)]  # a group stands together
    assert len(set(items)) == 10_000
    date = datetime.now(UTC).replace(microsecond=0) - timedelta(hours=1)
    for source, headline in items:
        assert put(source, headline, date=date) == 1
    repeats = items[::5] + items[2::20]  # 2,000 and 500 more
    assert len(set(repeats)) == 2500
    for source, headline in repeats[:1250]:  # before anybody works on them
        assert put(source, headline, date=date) == 0
    assert pending(conn) == 10_000

    def held_by_victim():
        return conn.execute(
            """SELECT 1 FROM pg_stat_activity
               WHERE application_name = 'victim' AND wait_event = 'PgSleep'"""
        ).fetchone()

    started = time.monotonic()
    copies = {n: start(n, tmp_path / f"{n}.log") for n in ("victim", "second", "third")}
    try:
        wait_for(held_by_victim, 300, "the victim holds an item")
        held = [
            row["id"]
            for row in conn.execute(
                """SELECT id FROM items WHERE pending_since IS NOT NULL AND id NOT IN
                   (SELECT id FROM items WHERE pending_since IS NOT NULL
                    FOR UPDATE SKIP LOCKED)"""
            )
        ]
        assert held
        assert 0 < pending(conn) < 10_000  # on the way: some done, some not
        copies["victim"].kill()  # SIGKILL on Linux; Windows has no signals
        code = copies["victim"].wait(10)
        assert code != 0 if sys.platform == "win32" else code == -signal.SIGKILL
        for source, headline in repeats[1250:]:  # while the others work, some already matched
            assert put(source, headline, date=date) == 0
        wait_for(lambda: pending(conn) == 0, 900, "the queue is empty")
        seconds = time.monotonic() - started
        assert copies["second"].poll() is None and copies["third"].poll() is None
    finally:
        for copy in copies.values():
            copy.kill()
            copy.wait()
    print(f"\n10,000 items matched in {seconds:.0f} s")
    for name_ in ("second", "third"):
        log = (tmp_path / f"{name_}.log").read_text()
        assert "cannot match" not in log and "queue: trying again" not in log, log[-3000:]

    # Counted in the database itself.
    counts = conn.execute(
        """SELECT count(*) AS items,
                  count(DISTINCT (source_id, feed_key)) AS keys,
                  count(DISTINCT (source_id, headline)) AS headlines,
                  count(*) FILTER (WHERE story_id IS NULL) AS without_story,
                  count(*) FILTER (WHERE pending_since IS NOT NULL) AS queued,
                  count(DISTINCT story_id) AS stories
           FROM items"""
    ).fetchone()
    print(f"in the database: {counts}")
    assert counts == {
        "items": 10_000,
        "keys": 10_000,
        "headlines": 10_000,
        "without_story": 0,
        "queued": 0,
        "stories": GROUPS,
    }
    rows = conn.execute("SELECT id, source_id, headline, story_id FROM items").fetchall()
    assert set(held) <= {row["id"] for row in rows}
    found: dict = {}
    for row in rows:
        found.setdefault(row["story_id"], set()).add((row["source_id"], row["headline"]))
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


def test_a_changed_tool_list_counts_for_stored_items_too(conn, put, match, known_tools):
    put("a", "A hole in NGINX")
    put("a", "Nothing to see here", key="other")
    match()
    conn.execute("UPDATE items SET tools = '{}'")  # as matched by a list without NGINX
    stories = conn.execute("SELECT story_id FROM items ORDER BY id").fetchall()

    assert rematch(conn, known_tools) == 1
    rows = conn.execute("SELECT tools, story_id FROM items ORDER BY id").fetchall()
    assert [row["tools"] for row in rows] == [["nginx"], []]
    assert [{"story_id": row["story_id"]} for row in rows] == stories
    assert rematch(conn, known_tools) == 0
