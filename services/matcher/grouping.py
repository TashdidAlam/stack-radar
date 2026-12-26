"""Which story an item belongs to (rules 13 to 16)."""

import re
import uuid
from datetime import timedelta

from common.tools import Tool, find

GROUP_LOCK = 4202
MAX_APART = timedelta(hours=48)
MIN_SHARED_WORDS = 4
MIN_SHARE = 0.6
FILLER = frozenset(
    "a an and are as at be been by for from has have in into is it its of on or over "
    "now than that the their this to was were will with".split()
)
# Words that headlines use for the same thing: a security hole.
SAME = {
    "bug": "flaw",
    "hole": "flaw",
    "vulnerability": "flaw",
    "bugs": "flaws",
    "holes": "flaws",
    "vulnerabilities": "flaws",
}
CVE = re.compile(r"cve-([0-9]{4})-([0-9]{4,})")
WORD = re.compile(r"[0-9]+(?:\.[0-9]+)+|[^\W_]+")
NUMBER = re.compile(r"[0-9]+(?:\.[0-9]+)*")


def words(headline: str) -> list[str]:
    """The headline without case, punctuation and filler words, the words of SAME as one."""
    text = headline.casefold().replace("’", "").replace("'", "")
    text = CVE.sub(r" cve\1x\2 ", text)  # a CVE number is one word
    return sorted({SAME.get(word, word) for word in WORD.findall(text)} - FILLER)


def numbers(headline: str) -> list[str]:
    """The numbers in a headline, without those of CVEs."""
    text = CVE.sub(" ", headline.casefold())
    text = re.sub(r"(?<=[0-9]),(?=[0-9]{3})", "", text)
    return sorted(set(NUMBER.findall(text)))


def similarity(a: list[str], b: list[str]) -> float:
    """The share of common words, or 0 if the two headlines are not similar enough."""
    shared = len(set(a) & set(b))
    if shared < MIN_SHARED_WORDS:
        return 0.0
    share = shared / len(set(a) | set(b))
    return share if share >= MIN_SHARE else 0.0


def _fit(item: dict, other: dict, known: list[Tool]) -> float:
    """How similar two items are by headline, or 0 if rule 14 keeps them apart."""
    if item["source_id"] == other["source_id"]:
        return 0.0
    if abs(item["item_time"] - other["item_time"]) > MAX_APART:
        return 0.0
    mine, theirs = item["shown_cves"], other["shown_cves"]
    if mine and theirs and mine != theirs:
        return 0.0
    share = similarity(item["words"], words(other["headline"]))
    if not share or item["numbers"] != numbers(other["headline"]):
        return 0.0
    named = find(known, other["headline"], other["snippet"], bool(theirs), other["source_id"])
    if item["tools"] != named:
        return 0.0
    return share


def _by_cves(conn, item: dict):
    """Rule 13: a story that names exactly the same set of CVEs.

    An item that waits after a correction is not a member until it is matched again.
    """
    row = conn.execute(
        """SELECT story_id FROM items
           WHERE id <> %(id)s AND pending_since IS NULL AND story_id IN (
               SELECT story_id FROM items
               WHERE shown_cves = %(cves)s AND shown_cves <> '{}' AND id <> %(id)s
                 AND pending_since IS NULL)
           GROUP BY story_id
           HAVING max(item_time) >= now() - interval '14 days'
              AND bool_and(shown_cves = '{}' OR shown_cves = %(cves)s)
           ORDER BY story_id IS NOT DISTINCT FROM %(mine)s DESC, min(first_seen_at), story_id
           LIMIT 1""",
        {"id": item["id"], "cves": item["shown_cves"], "mine": item["story_id"]},
    ).fetchone()
    return row and row["story_id"]


def _by_headline(conn, item: dict, known: list[Tool]):
    """Rules 14 and 15: the item must fit every item of the story."""
    if len(item["words"]) < MIN_SHARED_WORDS:
        return None
    near = conn.execute(
        """SELECT DISTINCT story_id FROM items
           WHERE story_id IS NOT NULL AND pending_since IS NULL AND id <> %(id)s
             AND source_id <> %(source)s
             AND item_time BETWEEN %(time)s - interval '48 hours'
                               AND %(time)s + interval '48 hours'
             AND words && %(words)s::text[] AND numbers = %(numbers)s::text[]
             AND (SELECT count(*) FROM unnest(words) w
                  WHERE w = ANY(%(words)s::text[])) >= %(shared)s""",
        {
            "id": item["id"],
            "source": item["source_id"],
            "time": item["item_time"],
            "words": item["words"],
            "numbers": item["numbers"],
            "shared": MIN_SHARED_WORDS,
        },
    ).fetchall()
    if not near:
        return None
    stories: dict = {}
    for other in conn.execute(
        """SELECT story_id, source_id, headline, snippet, shown_cves, item_time, first_seen_at
           FROM items
           WHERE story_id = ANY(%s) AND id <> %s AND pending_since IS NULL""",
        [[row["story_id"] for row in near], item["id"]],
    ):
        stories.setdefault(other["story_id"], []).append(other)
    best = []
    for story_id, others in stories.items():
        shares = [_fit(item, other, known) for other in others]
        if all(shares):
            first = min(other["first_seen_at"] for other in others)
            best.append((-max(shares), story_id != item["story_id"], first, story_id))
    return min(best)[3] if best else None


def _correction_waits(conn) -> bool:
    """Is a corrected item still to be matched again? One that failed and waits for
    its next try doesn't count, so it can't block the others (rule 29)."""
    # clock_timestamp: the correction may be newer than this transaction.
    return (
        conn.execute(
            """SELECT 1 FROM items WHERE pending_since IS NOT NULL AND story_id IS NOT NULL
                   AND retry_at <= clock_timestamp() LIMIT 1"""
        ).fetchone()
        is not None
    )


def place(conn, item: dict, known: list[Tool]) -> uuid.UUID | None:
    """The story of this item, or None if it has to wait. Call it inside the
    transaction that stores the answer.

    The lock makes the copies of matcher decide one after the other, so two items
    of one story can't each start their own.

    A new item waits for corrected ones. Matched before them it would not see
    them, start a second story, and the first one would lose its ID.
    """
    conn.execute("SELECT pg_advisory_xact_lock(%s)", [GROUP_LOCK])
    story = _by_cves(conn, item) if item["shown_cves"] else None
    story = story or _by_headline(conn, item, known)
    # Asked after the searches: what they could not see is then seen here.
    if item["story_id"] is None and _correction_waits(conn):
        return None
    if story:
        return story
    # A corrected item keeps the ID of its story if no matched item is left in it.
    if item["story_id"]:
        shared = conn.execute(
            """SELECT 1 FROM items
               WHERE story_id = %s AND id <> %s AND pending_since IS NULL LIMIT 1""",
            [item["story_id"], item["id"]],
        ).fetchone()
        if not shared:
            return item["story_id"]
    return uuid.uuid4()
