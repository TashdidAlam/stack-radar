"""Posts of Hacker News and Lobsters. Everything in them is untrusted text."""

import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime

from common.download import Failure
from fetcher.feeds import MAX_HEADLINE, clean_url, parse_date, plain

MAX_POSTS = 500
MAX_COUNT = 10_000_000
HN_ID = re.compile(r"[0-9]{1,20}")
LOBSTERS_ID = re.compile(r"[a-z0-9]{1,20}")


@dataclass
class Post:
    id: str
    headline: str
    url: str | None
    talk_url: str
    points: int
    comments: int
    posted_at: datetime


def _count(value) -> int | None:
    if type(value) is not int or not 0 <= value <= MAX_COUNT:
        return None
    return value


def _time(value) -> datetime | None:
    if isinstance(value, str):
        return parse_date(value)
    if type(value) is int and 0 < value < 4_000_000_000:
        return datetime.fromtimestamp(value, UTC)
    return None


def _post(row: dict, kind: str) -> Post | None:
    """None if something is missing or wrong. The link to the talk is built here, not taken."""
    if kind == "hackernews":
        post_id, pattern = row.get("objectID"), HN_ID
        talk, points, comments = "https://news.ycombinator.com/item?id={}", "points", "num_comments"
        when = row.get("created_at_i")
    else:
        post_id, pattern = row.get("short_id"), LOBSTERS_ID
        talk, points, comments = "https://lobste.rs/s/{}", "score", "comment_count"
        when = row.get("created_at")
    title = row.get("title")
    if not isinstance(post_id, str) or not pattern.fullmatch(post_id) or not isinstance(title, str):
        return None
    headline = plain(title, MAX_HEADLINE)
    score, talked, posted = _count(row.get(points)), _count(row.get(comments)), _time(when)
    if not headline or score is None or posted is None:
        return None
    link = row.get("url")
    return Post(
        post_id,
        headline,
        clean_url(link) if isinstance(link, str) else None,
        talk.format(post_id),
        score,
        talked or 0,
        posted,
    )


def parse(body: bytes, kind: str) -> list[Post]:
    """The usable posts of an answer. Raises Failure."""
    try:
        data = json.loads(body)
        rows = data["hits"] if kind == "hackernews" else data
        if not isinstance(rows, list):
            raise TypeError("not a list of posts")
    except (ValueError, KeyError, TypeError, RecursionError) as error:
        raise Failure("unreadable", str(error)) from error
    if not rows:
        raise Failure("empty")
    posts = {}
    for row in rows[:MAX_POSTS]:
        if isinstance(row, dict) and (post := _post(row, kind)):
            posts.setdefault(post.id, post)
    if not posts:
        raise Failure("unreadable", "no usable post")
    return list(posts.values())
