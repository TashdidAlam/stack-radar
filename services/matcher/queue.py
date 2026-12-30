"""Take one pending item from the queue and match it."""

import logging

import psycopg

from common.tools import Tool, find
from matcher import grouping

log = logging.getLogger("matcher")


def _match(conn: psycopg.Connection, item: dict, known: list[Tool]) -> bool:
    """False if the item has to wait."""
    item["tools"] = find(
        known, item["headline"], item["snippet"], bool(item["shown_cves"]), item["source_id"]
    )
    item["words"] = grouping.words(item["headline"])
    item["numbers"] = grouping.numbers(item["headline"])
    story = grouping.place(conn, item, known)
    if story is None:
        return False
    conn.execute(
        """UPDATE items SET tools = %s, words = %s, numbers = %s, story_id = %s,
               pending_since = NULL
           WHERE id = %s""",
        [item["tools"], item["words"], item["numbers"], story, item["id"]],
    )
    if item["cves"]:
        conn.execute(
            "INSERT INTO cve_facts (cve) SELECT unnest(%s::text[]) ON CONFLICT DO NOTHING",
            [item["cves"]],
        )
        conn.execute(
            "INSERT INTO fixes (cve) SELECT unnest(%s::text[]) ON CONFLICT DO NOTHING",
            [item["cves"]],
        )
    return True


def rematch(conn: psycopg.Connection, known: list[Tool]) -> int:
    """Find the tools of the stored items again, so that a changed tools.yaml counts for
    old news too. Stories stay as they are. Pending items are left to the queue.
    Returns how many items changed."""
    changed = 0
    with conn.transaction():
        rows = conn.execute(
            """SELECT id, source_id, headline, snippet, shown_cves, tools FROM items
               WHERE pending_since IS NULL AND item_time >= now() - interval '14 days'
               ORDER BY id FOR UPDATE"""
        ).fetchall()
        for row in rows:
            found = find(
                known, row["headline"], row["snippet"], bool(row["shown_cves"]), row["source_id"]
            )
            if found != row["tools"]:
                conn.execute("UPDATE items SET tools = %s WHERE id = %s", [found, row["id"]])
                changed += 1
    return changed


def process_one(conn: psycopg.Connection, known: list[Tool]) -> bool:
    """False if there was nothing to do yet. The row stays locked until the work is
    committed, so another copy skips it, and gets it if this one dies.

    Corrected items (they have a story) come first, see grouping.place."""
    with conn.transaction():
        item = conn.execute(
            """SELECT * FROM items WHERE pending_since IS NOT NULL AND retry_at <= now()
               ORDER BY (story_id IS NULL), retry_at, id LIMIT 1 FOR UPDATE SKIP LOCKED"""
        ).fetchone()
        if item is None:
            return False
        try:
            with conn.transaction():
                return _match(conn, item, known)
        except Exception:
            if conn.broken:
                raise
            log.exception("cannot match item from %s: %s", item["source_id"], item["url"])
            conn.execute(
                "UPDATE items SET retry_at = now() + interval '1 minute' WHERE id = %s",
                [item["id"]],
            )
    return True
