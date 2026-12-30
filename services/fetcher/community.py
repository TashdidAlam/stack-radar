"""Posts of Hacker News (JSON) and Lobsters (RSS). Everything in them is untrusted text."""

import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime

from defusedxml import ElementTree

from common.download import Failure
from fetcher.feeds import MAX_HEADLINE, clean_url, parse_date, plain

MAX_POSTS = 500
MAX_COUNT = 10_000_000
HN_ID = re.compile(r"[0-9]{1,20}")
LOBSTERS_TALK = re.compile(r"https://lobste\.rs/s/([a-z0-9]{1,20})")


@dataclass
class Post:
    id: str
    headline: str
    url: str | None
    talk_url: str
    points: int | None  # a feed gives neither of the two
    comments: int | None
    posted_at: datetime


def _count(value) -> int | None:
    if type(value) is not int or not 0 <= value <= MAX_COUNT:
        return None
    return value


def _headline(title) -> str:
    return plain(title, MAX_HEADLINE) if isinstance(title, str) else ""


def _hacker_news(row: dict) -> Post | None:
    """None if something is missing or wrong. The link to the talk is built here, not taken."""
    post_id, when = row.get("objectID"), row.get("created_at_i")
    headline = _headline(row.get("title"))
    score, talked = _count(row.get("points")), _count(row.get("num_comments"))
    if not isinstance(post_id, str) or not HN_ID.fullmatch(post_id) or not headline:
        return None
    if score is None or type(when) is not int or not 0 < when < 4_000_000_000:
        return None
    link = row.get("url")
    return Post(
        post_id,
        headline,
        clean_url(link) if isinstance(link, str) else None,
        f"https://news.ycombinator.com/item?id={post_id}",
        score,
        talked or 0,
        datetime.fromtimestamp(when, UTC),
    )


def _lobsters(item) -> Post | None:
    """One item of the feed. Only the ID is taken from its link to the talk."""
    fields = {child.tag: child.text or "" for child in item}
    talk = LOBSTERS_TALK.fullmatch(fields.get("guid", "").strip())
    headline = _headline(fields.get("title"))
    posted = parse_date(fields.get("pubDate", ""))
    if not talk or not headline or posted is None:
        return None
    url = clean_url(fields.get("link", ""))
    if url and url.startswith("https://lobste.rs/s/"):  # a post that is only text
        url = None
    return Post(talk[1], headline, url, talk[0], None, None, posted)


def _json_rows(body: bytes) -> list:
    try:
        rows = json.loads(body)["hits"]
        if not isinstance(rows, list):
            raise TypeError("not a list of posts")
    except (ValueError, KeyError, TypeError, RecursionError) as error:
        raise Failure("unreadable", str(error)) from error
    return rows


def _rss_rows(body: bytes) -> list:
    try:
        root = ElementTree.fromstring(body)
    except Exception as error:  # not XML, or XML with entities
        raise Failure("unreadable", f"{type(error).__name__}: {error}") from error
    if root.tag != "rss":
        raise Failure("unreadable", "not an RSS feed")
    return root.findall("channel/item")


def parse(body: bytes, kind: str) -> list[Post]:
    """The usable posts of an answer. Raises Failure."""
    if kind == "hackernews":
        rows = _json_rows(body)
        read = lambda row: _hacker_news(row) if isinstance(row, dict) else None  # noqa: E731
    else:
        rows, read = _rss_rows(body), _lobsters
    if not rows:
        raise Failure("empty")
    posts = {}
    for row in rows[:MAX_POSTS]:
        if post := read(row):
            posts.setdefault(post.id, post)
    if not posts:
        raise Failure("unreadable", "no usable post")
    return list(posts.values())
