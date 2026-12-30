"""Read status pages: open incidents, planned work, and what was fixed. All of it is untrusted."""

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from defusedxml import ElementTree

from common.download import Failure
from fetcher.feeds import MAX_HEADLINE, MAX_SNIPPET, clean_url, parse_date, plain, strip_markup

KEEP = timedelta(days=14)  # resolved incidents older than this are not kept
AHEAD = timedelta(days=14)  # planned work further away is not kept
MAX_ROWS = 2000  # entries of one answer that are looked at
MAX_INCIDENTS = 100  # per status page

# The words of the status pages. Any other word means that the problem is still open.
RESOLVED = ("resolved", "completed", "complete", "postmortem")
PLANNED = ("scheduled", "in progress", "verifying", "maintenance")

AWS_REGION = re.compile(r"[a-z]{2}(?:-gov)?-[a-z]+-[0-9]$")
# No two parts that can both take the same spaces: a long run of them would take hours.
STRONG = re.compile(r"<strong>([^<]{1,200})</strong>(.*?)(?:</p>|$)", re.DOTALL)
BOLD = re.compile(r"<b>\s*Status:([^<]{1,200})</b>(.*?)(?:<b>|$)", re.DOTALL)
GOOGLE_PATH = re.compile(r"incidents/[A-Za-z0-9]{1,60}")
STATUSIO_ID = re.compile(r"[a-f0-9]{1,40}")


@dataclass
class Incident:
    id: str
    title: str
    url: str
    note: str
    state: str  # open, planned or resolved
    started_at: datetime | None
    updated_at: datetime


def _id(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8", "replace")).hexdigest()[:16]


def _text(value, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return plain(strip_markup(value), limit)


def _date(value) -> datetime | None:
    return parse_date(value) if isinstance(value, str) else None


def _state(word: str) -> str:
    word = word.strip().lower()
    if word.startswith(RESOLVED):
        return "resolved"
    if any(planned in word for planned in PLANNED):
        return "planned"
    return "open"


def _incident(raw_id: str, title, url: str | None, note: str, state: str,
              started: datetime | None, updated: datetime | None,
              page: str) -> Incident | None:  # fmt: skip
    title = _text(title, MAX_HEADLINE)
    updated = updated or started
    if not title or not raw_id or updated is None:
        return None
    return Incident(_id(raw_id), title, url or page, note, state, started, updated)


def _xml(body: bytes, root_name: str):
    try:
        root = ElementTree.fromstring(body)
    except Exception as error:  # not XML, or XML with entities
        raise Failure("unreadable", f"{type(error).__name__}: {error}") from error
    if root.tag.rsplit("}", 1)[-1] != root_name:
        raise Failure("unreadable", f"not a {root_name} feed")
    return root


def _fields(element) -> dict[str, str]:
    """The first of each child. A link of Atom gives its address."""
    fields: dict[str, str] = {}
    for child in element:
        name = child.tag.rsplit("}", 1)[-1].lower()
        value = child.get("href") if name == "link" and child.get("href") else child.text
        fields.setdefault(name, value or "")
    return fields


def _rss(body: bytes) -> list[dict[str, str]]:
    root = _xml(body, "rss")
    return [_fields(e) for e in root.findall("channel/item")[:MAX_ROWS]]


def _atom(body: bytes) -> list[dict[str, str]]:
    root = _xml(body, "feed")
    entries = [e for e in root if e.tag.rsplit("}", 1)[-1] == "entry"]
    return [_fields(e) for e in entries[:MAX_ROWS]]


def _aws(body: bytes, page: str) -> list:
    """One entry per update. The updates of one event share the part of the ID before the time."""
    events: dict[str, list] = {}
    for fields in _rss(body):
        guid = fields.get("guid", "").strip()
        date = _date(fields.get("pubdate", ""))
        if not guid or date is None:
            continue
        key = guid.partition("#")[2].rpartition("_")[0] or guid
        events.setdefault(key, []).append((date, fields))
    result = []
    for key, updates in events.items():
        updates.sort(key=lambda update: update[0])
        date, latest = updates[-1]
        title = latest.get("title", "")
        state = "resolved" if re.search(r"\[resolved\]|operating normally", title, re.I) else "open"
        region = AWS_REGION.search(key)
        if region:
            title = f"{title} ({region[0]})"
        note = _text(latest.get("description"), MAX_SNIPPET)
        result.append(_incident(key, title, page, note, state, updates[0][0], date, page))
    return result


def _azure(body: bytes, page: str) -> list:
    """The feed lists only what is wrong now. Nothing wrong is an empty feed."""
    result = []
    for fields in _rss(body):
        date = _date(fields.get("pubdate", ""))
        note = _text(fields.get("description"), MAX_SNIPPET)
        key = fields.get("guid") or fields.get("title", "")
        url = clean_url(fields.get("link", ""))
        result.append(_incident(key, fields.get("title"), url, note, "open", date, date, page))
    return result


def _statuspage(body: bytes, page: str) -> list:
    """GitHub, Cloudflare and Claude. The first bold word of an entry is its newest state."""
    result = []
    for fields in _atom(body):
        match = STRONG.search(fields.get("content", "")[:500_000])
        state = _state(match[1]) if match else "open"
        note = _text(match[2].lstrip(" -"), MAX_SNIPPET) if match else ""
        result.append(
            _incident(
                fields.get("id", ""),
                fields.get("title"),
                clean_url(fields.get("link", "")),
                note.lstrip("- "),
                state,
                _date(fields.get("published", "")),
                _date(fields.get("updated", "")),
                page,
            )  # fmt: skip
        )
    return result


def _incidentio(body: bytes, page: str) -> list:
    """OpenAI and HashiCorp. An entry starts with "Status: word"."""
    result = []
    for fields in _atom(body):
        content = fields.get("content") or fields.get("summary", "")
        match = BOLD.search(content[:500_000])
        state = _state(match[1]) if match else "open"
        note = _text(match[2], MAX_SNIPPET) if match else ""
        result.append(
            _incident(
                fields.get("id", ""),
                fields.get("title"),
                clean_url(fields.get("link", "")),
                note,
                state,
                _date(fields.get("published", "")),
                _date(fields.get("updated", "")),
                page,
            )  # fmt: skip
        )
    return result


def _json(body: bytes):
    try:
        return json.loads(body)
    except (ValueError, RecursionError) as error:
        raise Failure("unreadable", str(error)) from error


def _rows(value) -> list:
    if not isinstance(value, list):
        raise Failure("unreadable", "not a list")
    return [row for row in value[:MAX_ROWS] if isinstance(row, dict)]


def _google(body: bytes, page: str) -> list:
    """incidents.json of Google Cloud. A problem is open while it has no end."""
    result = []
    for row in _rows(_json(body)):
        raw_id = row.get("id")
        path = row.get("uri")
        url = page + path if isinstance(path, str) and GOOGLE_PATH.fullmatch(path) else None
        update = row.get("most_recent_update")
        note = update.get("text") if isinstance(update, dict) else None
        note = _text(note.replace("#", " ").replace("*", " ") if isinstance(note, str) else "",
                     MAX_SNIPPET)  # fmt: skip
        state = "resolved" if row.get("end") else "open"
        result.append(
            _incident(
                raw_id if isinstance(raw_id, str) else "",
                row.get("external_desc"),
                url,
                note,
                state,
                _date(row.get("begin")),
                _date(row.get("modified")),
                page,
            )  # fmt: skip
        )
    return result


def _statusio(body: bytes, page: str) -> list:
    """The public status API of GitLab's page. It lists what is open and what is planned."""
    data = _json(body)
    result_data = data.get("result") if isinstance(data, dict) else None
    maintenance = result_data.get("maintenance") if isinstance(result_data, dict) else None
    if not isinstance(maintenance, dict):
        raise Failure("unreadable", "not a status answer")
    groups = [
        ("incident", "open", _rows(result_data.get("incidents"))),
        ("maintenance", "planned", _rows(maintenance.get("active"))),
        ("maintenance", "planned", _rows(maintenance.get("upcoming"))),
    ]
    result = []
    for path, state, rows in groups:
        for row in rows:
            raw_id = row.get("_id")
            if not isinstance(raw_id, str) or not STATUSIO_ID.fullmatch(raw_id):
                continue
            messages = row.get("messages")
            messages = [m for m in messages if isinstance(m, dict)] if isinstance(
                messages, list
            ) else []  # fmt: skip
            newest = max(messages, key=lambda m: str(m.get("datetime")), default={})
            started = _date(row.get("datetime_planned_start") or row.get("datetime_open"))
            updated = _date(newest.get("datetime")) or _date(row.get("datetime_open"))
            link = f"{page}pages/{path}/5b36dc6502d06804c08349f7/{raw_id}"
            note = _text(newest.get("details"), MAX_SNIPPET)
            result.append(
                _incident(raw_id, row.get("name"), link, note, state, started, updated, page)
            )
    return result


READERS = {
    "aws": _aws,
    "azure": _azure,
    "statuspage": _statuspage,
    "incidentio": _incidentio,
    "google": _google,
    "statusio": _statusio,
}
# These list only what is going on, so an empty answer means that nothing is wrong. The others
# keep a history: an empty one is a broken page, not good news.
EMPTY_IS_FINE = {"aws", "azure", "statusio"}


def relevant(incident: Incident, now: datetime) -> bool:
    if incident.state == "open":
        return True
    if incident.state == "resolved":
        return incident.updated_at >= now - KEEP
    start = incident.started_at or incident.updated_at
    return now - KEEP <= start <= now + AHEAD


def parse(body: bytes, kind: str, page: str) -> list[Incident]:
    """The incidents of a status page that matter now. Raises Failure."""
    found = READERS[kind](body, page)
    if not found and kind not in EMPTY_IS_FINE:
        raise Failure("empty")
    incidents = {i.id: i for i in found if i}
    if found and not incidents:
        raise Failure("unreadable", "no usable incident")
    now = datetime.now(UTC)
    kept = [i for i in incidents.values() if relevant(i, now)]
    kept.sort(key=lambda i: (i.state != "open", -i.updated_at.timestamp()))
    return kept[:MAX_INCIDENTS]
