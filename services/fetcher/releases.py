"""The releases of a GitHub repository, as news items. Everything in them is untrusted."""

import json
import re

from common.download import Failure
from fetcher.feeds import MAX_HEADLINE, Entry, find_cves, parse_date, plain

MAX_RELEASES = 100
MAX_BODY = 500_000
TAG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,59}")
SECURITY = re.compile(
    r"\bsecurity (fix(es)?|update|release|patch(es)?)\b|^#+\s*security\b", re.I | re.M
)


def parse(body: bytes, product: str, repository: str) -> list[Entry]:
    """Releases that are out, not drafts or pre-releases. The headline is built here from the tag,
    and the text of the release is only searched: for CVE numbers and for security fixes."""
    try:
        rows = json.loads(body)
        if not isinstance(rows, list):
            raise TypeError("not a list of releases")
    except (ValueError, TypeError, RecursionError) as error:
        raise Failure("unreadable", str(error)) from error
    if not rows:
        raise Failure("empty")
    entries, usable = {}, 0
    for row in rows[:MAX_RELEASES]:
        if not isinstance(row, dict):
            continue
        number, tag, url = row.get("id"), row.get("tag_name"), row.get("html_url")
        published = row.get("published_at")
        if type(number) is not int or not isinstance(tag, str) or not TAG.fullmatch(tag):
            continue
        # The link is only taken if it leads to this release of this repository.
        if url != f"https://github.com/{repository}/releases/tag/{tag}":
            continue
        usable += 1
        if row.get("draft") is not False or row.get("prerelease") is not False:
            continue
        date = parse_date(published) if isinstance(published, str) else None
        text = row.get("body")
        text = text[:MAX_BODY] if isinstance(text, str) else ""
        cves = find_cves(text)
        warns = bool(cves) or bool(SECURITY.search(text))
        headline = f"{product} {tag} released"
        if warns:
            headline += " with security fixes"
        entry = Entry(f"id:github:{number}", plain(headline, MAX_HEADLINE), "", url, date, cves, [])
        entry.topic = "security" if warns else None
        entries.setdefault(entry.key, entry)
    if not usable:
        raise Failure("unreadable", "no usable release")
    return list(entries.values())
