"""Step 7 of 2.0: the attack test of the whole app."""

import re
import time
from pathlib import Path

import pytest
from feedserver import rss

from fetcher import feeds, status
from fetcher.run import run_once

ROOT = Path(__file__).parents[2]


@pytest.mark.parametrize(
    "kind,entry",
    [
        ("statuspage", "<strong>{space}&lt;"),
        ("statuspage", "<strong>{space}</strong>{space}"),
        ("incidentio", "<b>Status:{space}&lt;"),
        ("incidentio", "<b>{space}Status: {space}"),
    ],
)
def test_a_status_entry_with_endless_spaces_is_read_at_once(kind, entry):
    content = entry.format(space=" " * 400_000).replace("<", "&lt;").replace(">", "&gt;")
    body = (
        '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><title>Slow</title>'
        "<updated>2026-12-30T10:00:00Z</updated>"
        f'<content type="html">{content}</content></entry></feed>'
    ).encode()
    start = time.monotonic()
    status.parse(body, kind, "https://status.example/")
    assert time.monotonic() - start < 5


def _entry(number: int, cves: list[str], shown: list[str]) -> feeds.Entry:
    return feeds.Entry(f"k{number}", "h", "", "https://a.example/", None, sorted(cves), shown)


def test_one_feed_cannot_add_endless_cve_numbers():
    many = [f"CVE-2026-{n:05d}" for n in range(3000)]
    shown = ["CVE-2001-0001"]
    entries = [_entry(n, many + shown, shown) for n in range(8)]
    feeds.limit_cves(entries)
    assert [len(e.cves) for e in entries] == [2000, 2000, 1000, 1, 1, 1, 1, 1]
    # What the reader sees stays, and then the newest numbers.
    assert all("CVE-2001-0001" in e.cves for e in entries)
    assert "CVE-2026-02999" in entries[0].cves and "CVE-2026-00000" not in entries[0].cves


def test_a_normal_notice_keeps_all_its_cves():
    cves = [f"CVE-2026-{n:05d}" for n in range(600)]
    entries = [_entry(1, cves, [])]
    feeds.limit_cves(entries)
    assert entries[0].cves == cves


def test_the_limit_holds_when_a_feed_is_read(conn, sources, feed_server, known_tools):
    sources.feeds("a")
    many = " ".join(f"CVE-2026-{n:05d}" for n in range(3000))
    item = {"title": "Many holes", "link": "https://example.com/1", "description": many}
    feed_server.routes["/a"] = (200, {}, rss(item))
    run_once(known_tools)
    query = "SELECT cardinality(cves) AS n FROM items"
    assert conn.execute(query).fetchone()["n"] == feeds.MAX_ITEM_CVES


def test_every_action_is_pinned_to_a_full_commit():
    for workflow in (ROOT / ".github" / "workflows").glob("*.yml"):
        for used in re.findall(r"uses:\s*(\S+)", workflow.read_text()):
            assert used.startswith("./") or re.search(r"@[0-9a-f]{40}$", used), used
