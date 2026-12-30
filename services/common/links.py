"""Which story a community post belongs to. It only adds a link to the story (rule 4)."""

from datetime import timedelta
from functools import lru_cache
from urllib.parse import urlsplit

from common.words import numbers, similarity, words

MAX_APART = timedelta(hours=48)


# The api links the posts anew for every answer, and most addresses are the same as before.
@lru_cache(maxsize=20_000)
def address(url: str) -> str:
    """The same article with and without "www.", a slash at the end or http."""
    parts = urlsplit(url)
    host = (parts.hostname or "").removeprefix("www.")
    path = parts.path.rstrip("/")
    query = f"?{parts.query}" if parts.query else ""
    return f"{host}{path}{query}#{parts.fragment}" if parts.fragment else f"{host}{path}{query}"


def link(posts: list[dict], items: list[dict]) -> dict[tuple, object]:
    """(source_id, post_id) of a post to the story_id of the items. Posts without one are left out.

    By address first. Without one that fits, by the headline, as two articles would be joined.
    """
    by_url: dict[str, object] = {}
    by_word: dict[str, list[dict]] = {}
    for item in items:
        by_url.setdefault(address(item["url"]), item["story_id"])
        for word in item["words"]:
            by_word.setdefault(word, []).append(item)
    result = {}
    for post in posts:
        key = (post["source_id"], post["post_id"])
        if post["url"]:
            place = address(post["url"])
            # The front page of a site says nothing about which article is meant.
            if "/" in place and place in by_url:
                result[key] = by_url[place]
                continue
        mine, figures = words(post["headline"]), numbers(post["headline"])
        best = None
        for item in {id(i): i for word in mine for i in by_word.get(word, [])}.values():
            share = similarity(mine, item["words"])
            if (
                share
                and item["numbers"] == figures
                and abs(item["item_time"] - post["posted_at"]) <= MAX_APART
                and (best is None or share > best[0])
            ):
                best = (share, item["story_id"])
        if best:
            result[key] = best[1]
    return result
