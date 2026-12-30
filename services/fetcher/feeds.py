"""Turn the bytes of a feed into items: plain text and http links only."""

import hashlib
import html
import re
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import httpx
from defusedxml import ElementTree

from common.download import Failure
from common.tools import DASHES, Tool, names_release

MAX_HEADLINE = 300
MAX_SNIPPET = 200
MAX_MARKUP = 500_000  # characters of one field that are cleaned
MAX_URL = 2000
# CVE numbers that one item and one read of a feed can add. A kernel notice names hundreds;
# without a limit one hostile feed makes the answers of the API too large for a browser.
MAX_ITEM_CVES = 2000
MAX_FEED_CVES = 5000
BLOCK_TAGS = {"address", "article", "blockquote", "br", "dd", "div", "dt", "h1", "h2", "h3",
              "h4", "h5", "h6", "hr", "li", "ol", "p", "pre", "section", "table", "td", "th",
              "tr", "ul"}  # fmt: skip
FORMATTING = re.compile(
    r"</?(a|b|br|code|div|em|font|h[1-6]|i|li|mark|p|small|span|strong|sub|sup|u|ul)"
    r"(?:\s[^<>]*)?/?>",
    re.IGNORECASE,
)
# Characters that take no space but are not in the Unicode classes below.
INVISIBLE = {0x115F, 0x1160, 0x2800, 0x3164, 0xFFA0, *range(0xFE00, 0xFE10)}
CVE = re.compile(r"(?<![A-Za-z0-9])CVE-([0-9]{4})-([0-9]{4,19})(?![0-9])", re.IGNORECASE)
# With one of these a post is read as a warning, not as a release post.
WARNING = re.compile(
    r"\b(flaws?|bugs?|holes?|vulnerab\w*|exploit\w*|attack\w*|zero-days?|hack\w*|rce"
    r"|take-?overs?|malware|backdoor\w*|compromis\w*|advisor(y|ies)"
    r"|security (fix(es)?|updates?|releases?|patch(es)?))\b",
    re.IGNORECASE,
)


@dataclass
class Entry:
    key: str
    headline: str
    snippet: str
    url: str
    date: datetime | None
    cves: list[str]
    shown_cves: list[str]
    topic: str | None = None  # None: the topic of the feed


class _Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1
        elif tag in BLOCK_TAGS:
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.hidden = max(0, self.hidden - 1)
        elif tag in BLOCK_TAGS:
            self.parts.append(" ")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def strip_markup(text: str) -> str:
    parser = _Text()
    parser.feed(text[:MAX_MARKUP])
    parser.close()
    return "".join(parser.parts)


def _without_tag(match: re.Match) -> str:
    return " " if match[1].lower() in BLOCK_TAGS else ""


def plain(text: str, limit: int) -> str:
    """Rule 3: no formatting, control or invisible characters, and not too long."""
    text = FORMATTING.sub(_without_tag, text)
    kept = []
    for char in text:
        if char.isspace():
            kept.append(" ")
        elif unicodedata.category(char)[0] != "C" and ord(char) not in INVISIBLE:
            kept.append(char)
    text = " ".join("".join(kept).split())
    if len(text) > limit:
        text = text[: limit - 1].rstrip() + "…"
    return text


def find_cves(*texts: str) -> list[str]:
    found = set()
    for text in texts:
        for year, number in CVE.findall(text.translate(DASHES)):
            found.add(f"CVE-{year}-{number}")
    return sorted(found)


def clean_url(link: str) -> str | None:
    """An http or https link without utm_ parameters, or None."""
    link = link.strip()
    if not link or len(link) > MAX_URL or any(c.isspace() or not c.isprintable() for c in link):
        return None
    try:
        parts = urlsplit(link)
        if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
            return None
        query = parts.query
        if "utm_" in query.lower():
            pairs = parse_qsl(query, keep_blank_values=True)
            query = urlencode([p for p in pairs if not p[0].lower().startswith("utm_")])
        url = str(httpx.URL(urlunsplit(parts._replace(query=query))))
        # Percent-encoding can make it many times longer.
        return url if len(url) <= MAX_URL else None
    except (ValueError, httpx.InvalidURL):
        return None


def parse_date(text: str) -> datetime | None:
    text = text.strip()
    for read in (datetime.fromisoformat, parsedate_to_datetime):
        try:
            value = read(text)
            if value.tzinfo is None:
                value = value.replace(tzinfo=UTC)
            value = value.astimezone(UTC)
        except (ValueError, TypeError, OverflowError):
            continue
        return value if 1990 <= value.year <= 2100 else None
    return None


def _name(element) -> str:
    return element.tag.rsplit("}", 1)[-1].lower()


def _text(element) -> str:
    """The text of one field. XHTML children are read as text, with spaces between blocks."""
    for child in element.iter():
        if child is not element and _name(child) in BLOCK_TAGS:
            child.text = " " + (child.text or "")
            child.tail = " " + (child.tail or "")
    try:
        return "".join(element.itertext())
    except RecursionError:
        return ""


def _key(kind: str, value: str) -> str:
    """The key is in a unique index, which takes no long values."""
    if len(value) > 500:
        value = hashlib.sha256(value.encode()).hexdigest()
    return f"{kind}:{value}"


def _entry(element) -> Entry | None:
    fields: dict[str, str] = {}
    link = ""
    texts = []
    for child in element:
        name = _name(child)
        if name == "link":
            # Atom has the address in href, RSS as text.
            if child.get("href") is not None:
                if child.get("rel", "alternate") == "alternate":
                    link = link or child.get("href")
            else:
                link = link or (child.text or "")
            continue
        value = _text(child)
        fields.setdefault(name, value)
        if name not in ("guid", "id"):
            texts.append(value)

    headline = plain(html.unescape(fields.get("title", "")), MAX_HEADLINE)
    url = clean_url(link)
    if not headline or not url:
        return None
    body = fields.get("description") or fields.get("summary") or ""
    body = body or fields.get("encoded") or fields.get("content") or ""
    snippet = plain(strip_markup(body), MAX_SNIPPET)

    feed_id = (fields.get("guid") or fields.get("id") or "").strip().replace("\x00", "")
    key = _key("id", feed_id) if feed_id else _key("link", url.split("#", 1)[0])

    date = None
    for name in ("pubdate", "published", "date", "updated"):
        if fields.get(name, "").strip():
            date = parse_date(fields[name])
            break

    cves = find_cves(*texts, *(strip_markup(t) for t in texts if "<" in t))
    return Entry(key, headline, snippet, url, date, cves, find_cves(headline, snippet))


def limit_cves(entries: list[Entry]) -> None:
    """Numbers in the headline or snippet stay first, then the newest."""
    left = MAX_FEED_CVES
    for entry in entries:
        if len(entry.cves) > min(left, MAX_ITEM_CVES):
            shown = set(entry.shown_cves)
            rest = sorted(set(entry.cves) - shown, key=_cve_order, reverse=True)
            room = max(0, min(left, MAX_ITEM_CVES) - len(shown))
            entry.cves = sorted(shown.union(rest[:room]))
        left = max(0, left - len(entry.cves))


def _cve_order(cve: str) -> tuple[int, int]:
    _, year, number = cve.split("-")
    return int(year), int(number)


def drop_background_cves(
    entries: list[Entry], tools: list[Tool], first_seen: dict[str, datetime]
) -> None:
    """Rule 6: a release post names old holes further down. They are not taken.

    Call it only for feeds that are not security feeds. `first_seen` has the time
    of the stored items by key, for those without a usable date.
    """
    now = datetime.now(UTC)
    for entry in entries:
        warning = f"{entry.headline} {entry.snippet}".translate(DASHES)
        if entry.shown_cves or not names_release(tools, entry.headline) or WARNING.search(warning):
            continue
        date = entry.date
        if date is None or date > now + timedelta(hours=1):
            date = first_seen.get(entry.key, now)
        # The year three months back: in January the holes of last year are still new.
        limit = date.year - (date.month <= 3)
        entry.cves = [cve for cve in entry.cves if int(cve.split("-")[1]) >= limit]


def parse(body: bytes, prefix: str = "") -> list[Entry]:
    """The usable items of an RSS or Atom feed. Raises Failure."""
    try:
        root = ElementTree.fromstring(body)
    except Exception as error:  # not XML, or XML with entities
        raise Failure("unreadable", f"{type(error).__name__}: {error}") from error
    if _name(root) == "rss":
        elements = [e for channel in root for e in channel if _name(e) == "item"]
    elif _name(root) == "feed":
        elements = [e for e in root if _name(e) == "entry"]
    elif _name(root) == "rdf":  # RSS 1.0, the items stand beside the channel
        elements = [e for e in root if _name(e) == "item"]
    else:
        raise Failure("unreadable", f"not a feed: <{_name(root)[:50]}>")
    if not elements:
        raise Failure("empty")
    entries = {}
    for element in elements:
        if entry := _entry(element):
            if prefix:
                entry.headline = plain(prefix + entry.headline, MAX_HEADLINE)
            entries.setdefault(entry.key, entry)
    return list(entries.values())
