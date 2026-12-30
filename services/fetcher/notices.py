"""Services that are switched off: taken from the headlines of Azure Updates and Databricks."""

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

from common.tools import DASHES, Tool, find
from fetcher.feeds import Entry

RETIRE = re.compile(
    r"\b(retir\w+|deprecat\w+|end[- ]of[- ](support|life)|support\b.{0,60}\bends?"
    r"|no longer (be )?(supported|available)|switch(ed|ing)? off|shut(ting)? ?down)\b",
    re.IGNORECASE,
)
MONTHS = ("january", "february", "march", "april", "may", "june", "july", "august",
          "september", "october", "november", "december")  # fmt: skip
MONTH = r"(?P<month>jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}\.?"
DAY = r"(?P<day>[0-9]{1,2})(?:st|nd|rd|th)?"
YEAR = r"(?P<year>20[0-9]{2})"
DATES = [
    re.compile(rf"\b{MONTH} {DAY},? {YEAR}\b", re.IGNORECASE),
    re.compile(rf"\b{DAY} {MONTH},? {YEAR}\b", re.IGNORECASE),
    re.compile(r"\b(?P<year>20[0-9]{2})-(?P<number>[0-9]{2})-(?P<day>[0-9]{2})\b"),
]
FAR = timedelta(days=5 * 365)
PASSED = timedelta(days=30)  # a date that passed longer ago is not listed
RECENT = timedelta(days=90)  # a notice without a date is listed this long
MAX_NOTICES = 500


@dataclass
class Notice:
    key: str
    headline: str
    url: str
    ends_on: date | None
    published_at: datetime | None
    tools: list[str]


def _day(text: str, today: date) -> date | None:
    """The first date in a text that can be an end date."""
    text = text.translate(DASHES)
    found = []
    for pattern in DATES:
        for match in pattern.finditer(text):
            parts = match.groupdict()
            month = parts.get("number")
            if month is None:
                short = parts["month"].lower()
                month = next(i for i, m in enumerate(MONTHS, 1) if m.startswith(short))
            try:
                day = date(int(parts["year"]), int(month), int(parts["day"]))
            except ValueError:
                continue
            found.append((match.start(), day))
    for _, day in sorted(found):
        if day <= today + FAR:
            return day
    return None


def find_notices(entries: list[Entry], tools: list[Tool], tool: str) -> list[Notice]:
    """The entries whose headline says that something is switched off. `tool` is the one of the
    feed: it is added to what the headline and the snippet name."""
    now = datetime.now(UTC)
    today = now.date()
    result = []
    for entry in entries:
        if not RETIRE.search(entry.headline):
            continue
        ends_on = _day(entry.headline, today) or _day(entry.snippet, today)
        if ends_on is None:
            if entry.date is None or entry.date < now - RECENT:
                continue
        elif ends_on < today - PASSED:
            continue
        named = set(find(tools, entry.headline, entry.snippet, False)) | {tool}
        published = entry.date if entry.date and entry.date <= now + timedelta(hours=1) else None
        result.append(Notice(entry.key, entry.headline, entry.url, ends_on, published,
                             sorted(named)))  # fmt: skip
    result.sort(key=lambda n: (n.ends_on or date.max, n.headline))
    return result[:MAX_NOTICES]
