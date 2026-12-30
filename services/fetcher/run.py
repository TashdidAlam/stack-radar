"""One run of the fetcher: every feed and status page that is due, then the support dates."""

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import psycopg

from common import config, db
from common.download import Failure, download
from common.providers import PROVIDERS
from common.tools import Tool
from fetcher import community, feeds, notices, releases, status, support

MIN_GAP = timedelta(minutes=30)
MAX_AGE = timedelta(days=14)
KEEP = timedelta(days=90)  # older news is deleted once its feed no longer lists it
PARALLEL = 8

log = logging.getLogger("fetcher")

# The key decides. The same item again changes nothing; a changed one is updated
# in place and goes back into the queue (rules 1 and 2).
UPSERT = """
INSERT INTO items AS i (source_id, feed_key, topic, headline, snippet, url, feed_date,
                        published_at, cves, shown_cves)
VALUES (%(source)s, %(key)s, %(topic)s, %(headline)s, %(snippet)s, %(url)s, %(date)s,
        CASE WHEN %(date)s::timestamptz <= now() + interval '1 hour' THEN %(date)s END,
        %(cves)s, %(shown)s)
ON CONFLICT (source_id, feed_key) DO UPDATE SET
    headline = excluded.headline, snippet = excluded.snippet, url = excluded.url,
    cves = excluded.cves, shown_cves = excluded.shown_cves, feed_date = excluded.feed_date,
    published_at = CASE WHEN excluded.feed_date IS NOT DISTINCT FROM i.feed_date
                        THEN i.published_at ELSE excluded.published_at END,
    pending_since = coalesce(i.pending_since, now()), retry_at = now()
WHERE (i.headline, i.snippet, i.url, i.feed_date, i.cves)
      IS DISTINCT FROM
      (excluded.headline, excluded.snippet, excluded.url, excluded.feed_date, excluded.cves)
"""


def store(conn: psycopg.Connection, source: str, topic: str, entries: list) -> int:
    """Store the entries of one feed. Returns how many were new or changed."""
    oldest = datetime.now(UTC) - MAX_AGE
    rows = [
        {
            "source": source,
            "key": e.key,
            "topic": e.topic or topic,
            "headline": e.headline,
            "snippet": e.snippet,
            "url": e.url,
            "date": e.date,
            "cves": e.cves,
            "shown": e.shown_cves,
        }
        for e in entries
        if e.date is None or e.date >= oldest
    ]
    if not rows:
        return 0
    with conn.cursor() as cursor:
        cursor.executemany(UPSERT, rows)
        return cursor.rowcount


POST = """
INSERT INTO discussions (source_id, post_id, headline, url, talk_url, points, comments, posted_at)
VALUES (%(source)s, %(id)s, %(headline)s, %(url)s, %(talk_url)s, %(points)s, %(comments)s,
        %(posted_at)s)
ON CONFLICT (source_id, post_id) DO UPDATE SET
    headline = excluded.headline, url = excluded.url, points = excluded.points,
    comments = excluded.comments
"""


def store_posts(conn: psycopg.Connection, source: str, posts: list) -> None:
    oldest, newest = datetime.now(UTC) - MAX_AGE, datetime.now(UTC) + timedelta(hours=1)
    rows = [{"source": source, **vars(p)} for p in posts if oldest <= p.posted_at <= newest]
    with conn.cursor() as cursor:
        cursor.executemany(POST, rows)


def store_incidents(conn: psycopg.Connection, source: str, incidents: list) -> None:
    """A status page is a whole picture: what it no longer says is gone."""
    conn.execute("DELETE FROM incidents WHERE source_id = %s", [source])
    with conn.cursor() as cursor:
        cursor.executemany(
            """INSERT INTO incidents (source_id, incident_id, title, url, note, state,
                                      started_at, updated_at)
               VALUES (%(source)s, %(id)s, %(title)s, %(url)s, %(note)s, %(state)s,
                       %(started_at)s, %(updated_at)s)""",
            [{"source": source, **vars(i)} for i in incidents],
        )


def store_notices(conn: psycopg.Connection, source: str, found: list) -> None:
    conn.execute("DELETE FROM notices WHERE source_id = %s", [source])
    with conn.cursor() as cursor:
        cursor.executemany(
            """INSERT INTO notices (source_id, feed_key, headline, url, ends_on, published_at,
                                    tools)
               VALUES (%(source)s, %(key)s, %(headline)s, %(url)s, %(ends_on)s,
                       %(published_at)s, %(tools)s)""",
            [{"source": source, **vars(n)} for n in found],
        )


def read_feed(feed: dict, tools: list[Tool]) -> None:
    with db.connect() as conn:
        # Taking the turn and checking the 30 minutes is one statement (rule 26).
        claim = conn.execute(
            """UPDATE sources SET not_before = now() + %s
               WHERE id = %s AND not_before <= now() RETURNING etag, last_modified""",
            [max(MIN_GAP, timedelta(minutes=feed.get("every", 0))), feed["id"]],
        ).fetchone()
        if claim is None:
            log.info("%s: not due yet", feed["id"])
            return
        headers = dict(feed.get("headers", {}))
        if claim["etag"]:
            headers["If-None-Match"] = claim["etag"]
        if claim["last_modified"]:
            headers["If-Modified-Since"] = claim["last_modified"]
        kind = feed.get("kind")  # community sites, status pages and releases have one
        url = feed["url"]
        if "{since}" in url:
            since = datetime.now(UTC) - timedelta(days=1)
            url = url.replace("{since}", str(int(since.timestamp())))
        try:
            answer = download(url, headers)
            if answer.not_modified:
                db.record(conn, feed["id"], None)
                log.info("%s: not changed", feed["id"])
                return
            if kind in status.READERS:
                page = PROVIDERS.get(feed["id"], {}).get("page", url)
                incidents = status.parse(answer.body, kind, page)
                with conn.transaction():
                    store_incidents(conn, feed["id"], incidents)
                    _remember(conn, feed["id"], answer)
                log.info("%s: %d incidents", feed["id"], len(incidents))
                return
            if kind in ("hackernews", "lobsters"):
                posts = community.parse(answer.body, kind)
                with conn.transaction():
                    store_posts(conn, feed["id"], posts)
                    _remember(conn, feed["id"], answer)
                log.info("%s: %d posts", feed["id"], len(posts))
                return
            if kind == "github":
                entries = releases.parse(answer.body, feed["product"], feed["repository"])
            else:
                entries = feeds.parse(answer.body, feed.get("prefix", ""))
            feeds.limit_cves(entries)
            if feed["topic"] != "security":
                seen = conn.execute(
                    "SELECT feed_key, first_seen_at FROM items WHERE source_id = %s", [feed["id"]]
                )
                first_seen = {row["feed_key"]: row["first_seen_at"] for row in seen}
                feeds.drop_background_cves(entries, tools, first_seen)
            # "ok" and the new items become visible together (rule 29).
            with conn.transaction():
                changed = store(conn, feed["id"], feed["topic"], entries)
                if tool := feed.get("notices"):
                    # Notices of the whole feed, not only of the last 14 days.
                    found = notices.find_notices(entries, tools, tool)
                    store_notices(conn, feed["id"], found)
                conn.execute(
                    """DELETE FROM items WHERE source_id = %s AND item_time < now() - %s
                           AND NOT feed_key = ANY(%s)""",
                    [feed["id"], KEEP, [e.key for e in entries]],
                )
                _remember(conn, feed["id"], answer)
            log.info("%s: %d entries, %d new or changed", feed["id"], len(entries), changed)
        except Failure as failure:
            db.record(conn, feed["id"], failure.reason)
            log.warning("%s failed: %s", feed["id"], failure)
        except Exception:
            if conn.broken:
                raise  # the database is off: the run fails
            db.record(conn, feed["id"], "unreadable")
            log.exception("%s failed", feed["id"])


def _remember(conn: psycopg.Connection, source: str, answer) -> None:
    """The source answered well. What it sent back helps to ask "changed?" next time."""
    db.record(conn, source, None)
    conn.execute(
        "UPDATE sources SET etag = %s, last_modified = %s WHERE id = %s",
        [answer.etag, answer.last_modified, source],
    )


def clean_up(conn: psycopg.Connection) -> None:
    """Old posts, and what belongs to feeds that are no longer read."""
    conn.execute("DELETE FROM discussions WHERE posted_at < now() - %s", [KEEP])
    # What a website sent before it was taken off the public page goes at once.
    tables = ["incidents", "notices"]
    if config.public_only():
        tables += ["items", "discussions"]
    for table in tables:
        conn.execute(
            f"DELETE FROM {table} WHERE source_id NOT IN (SELECT id FROM sources WHERE active)"
        )
    conn.execute(
        """DELETE FROM items WHERE item_time < now() - %s
               AND source_id NOT IN (SELECT id FROM sources WHERE active)""",
        [KEEP],
    )


def run_once(tools: list[Tool]) -> None:
    sources = config.sources()
    with db.connect() as conn:
        db.prepare(conn, sources)
        clean_up(conn)
    with ThreadPoolExecutor(PARALLEL) as pool:
        others = [*sources.get("community", []), *sources.get("status", [])]
        every = [*sources["news"], *({"topic": None, **c} for c in others)]
        jobs = [pool.submit(read_feed, feed, tools) for feed in every]
        jobs.append(pool.submit(support.update, tools, sources["endoflife"]))
    for job in jobs:
        job.result()
