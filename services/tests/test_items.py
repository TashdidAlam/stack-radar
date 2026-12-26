"""Items from a feed to a story: 3a-4, 3a-5, 3a-6, 3a-7 (CVE numbers) and 3a-15."""

from datetime import UTC, datetime, timedelta
from email.utils import format_datetime

import pytest
from conftest import as_json, nvd
from feedserver import rss

from common import config, tools
from fetcher import feeds
from fetcher.run import run_once
from matcher import facts


def read(conn, known):
    """One run of the fetcher, without waiting for the 30 minutes."""
    conn.execute("UPDATE sources SET not_before = 'epoch'")
    run_once(known)


def ago(**delta):
    return format_datetime(datetime.now(UTC) - timedelta(**delta))


def item(n, **fields):
    return {"title": f"Item number {n}", "link": f"https://example.com/{n}", **fields}


def test_the_same_feed_twice_changes_nothing(conn, sources, feed_server, known_tools, stories):
    sources.feeds("a")
    feed_server.routes["/a"] = (200, {}, rss(item(1, guid="g1", pubDate=ago(hours=1)), item(2)))
    read(conn, known_tools)
    before = stories()
    read(conn, known_tools)
    query = "SELECT count(*) AS n FROM items WHERE pending_since IS NOT NULL"
    assert conn.execute(query).fetchone()["n"] == 0
    assert stories() == before
    assert len(before) == 2


def test_the_link_is_the_id_without_utm_and_fragment(conn, sources, feed_server, known_tools):
    sources.feeds("a")
    link = "https://example.com/post?id=7"
    feed_server.routes["/a"] = (200, {}, rss({"title": "One", "link": link + "&utm_source=x#a"}))
    read(conn, known_tools)
    feed_server.routes["/a"] = (200, {}, rss({"title": "One", "link": link + "&utm_source=y#b"}))
    read(conn, known_tools)
    assert conn.execute("SELECT count(*) AS n FROM items").fetchone()["n"] == 1


def test_a_corrected_headline(conn, sources, feed_server, known_tools, stories):
    sources.feeds("a")
    date = ago(hours=2)
    feed_server.routes["/a"] = (
        200, {}, rss({"title": "Flaw in NGINX", "link": "https://example.com/1", "guid": "1",
                      "pubDate": date}))  # fmt: skip
    read(conn, known_tools)
    (before,) = stories()
    feed_server.routes["/a"] = (
        200, {}, rss({"title": "Flaw in Redis", "link": "https://example.com/1", "guid": "1",
                      "pubDate": date}))  # fmt: skip
    read(conn, known_tools)
    (after,) = stories()
    assert after["id"] == before["id"]
    assert after["tools"] == ["redis"]
    assert [i["headline"] for i in after["items"]] == ["Flaw in Redis"]
    assert after["items"][0]["first_seen_at"] == before["items"][0]["first_seen_at"]


def times(found):
    """What must not move when a feed is read again, by link."""
    return {
        s["items"][0]["url"]: (
            s["items"][0]["published_at"],
            s["items"][0]["first_seen_at"],
            s["latest_at"],
        )
        for s in found
    }


def test_no_date_a_broken_date_and_tomorrow(conn, sources, feed_server, known_tools, stories):
    sources.feeds("a")
    feed_server.routes["/a"] = (
        200,
        {},
        rss(item(1), item(2, pubDate="next Tuesday"), item(3, pubDate=ago(days=-1))),
    )
    read(conn, known_tools)
    first = times(stories())
    assert len(first) == 3
    for published_at, first_seen_at, latest_at in first.values():
        assert published_at is None
        assert latest_at == first_seen_at
    read(conn, known_tools)
    assert times(stories()) == first


def test_tomorrow_has_passed_by_the_next_read(conn, sources, feed_server, known_tools, stories):
    sources.feeds("a")
    date = ago(days=1)
    feed_server.routes["/a"] = (200, {}, rss(item(1, guid="1", pubDate=date)))
    read(conn, known_tools)
    # As if that read had been 2 days ago, when the date was still tomorrow.
    conn.execute(
        "UPDATE items SET published_at = NULL, first_seen_at = first_seen_at - interval '2 days'"
    )
    first = times(stories())
    read(conn, known_tools)
    assert times(stories()) == first
    # A correction of something else doesn't bring the date back either.
    feed_server.routes["/a"] = (200, {}, rss(item(1, guid="1", pubDate=date, description="New")))
    read(conn, known_tools)
    (story,) = stories()
    assert story["items"][0]["snippet"] == "New"
    assert times([story]) == first
    assert next(iter(first.values()))[0] is None


def test_items_older_than_14_days_are_not_taken(conn, sources, feed_server, known_tools):
    sources.feeds("a")
    feed_server.routes["/a"] = (
        200, {}, rss(item(1, pubDate=ago(days=15)), item(2, pubDate=ago(days=13))))  # fmt: skip
    read(conn, known_tools)
    rows = conn.execute("SELECT headline FROM items").fetchall()
    assert [r["headline"] for r in rows] == ["Item number 2"]


def test_items_without_headline_or_web_link_are_skipped():
    entries = feeds.parse(
        rss(
            {"title": "No link"},
            {"link": "https://example.com/no-title"},
            {"title": "<b> </b>", "link": "https://example.com/empty"},
            {"title": "Script", "link": "javascript:alert(1)"},
            {"title": "Data", "link": "data:text/html,x"},
            {"title": "Relative", "link": "/a/b"},
            {"title": "Good", "link": "HTTPS://example.com/ok"},
        )
    )
    assert [(e.headline, e.url) for e in entries] == [("Good", "https://example.com/ok")]


def test_only_plain_text_is_kept(conn, sources, feed_server, known_tools):
    sources.feeds("a")
    body = (
        '<p>First</p><p>se<b>co</b>nd &amp; <a href="https://example.com/x">third</a>'
        '<img src="https://example.com/p.png"><script>alert(1)</script>\u200b\x85\u202e</p>'
    )
    feed_server.routes["/a"] = (
        200,
        {},
        rss(
            item(1, description=body + " word" * 100, title="A &lt;b&gt;bold&lt;/b&gt;\u00ad claim")
        ),
    )
    read(conn, known_tools)
    row = conn.execute("SELECT * FROM items").fetchone()
    assert row["headline"] == "A bold claim"
    assert row["snippet"].startswith("First second & third word")
    assert len(row["snippet"]) <= 200 and row["snippet"].endswith("…")
    assert not set("<>\u200b\x85\u202e") & set(row["snippet"])
    # 3a-15: nothing but these, so no article and no picture.
    assert set(row) == {
        "id", "source_id", "feed_key", "topic", "headline", "snippet", "url", "feed_date",
        "published_at", "first_seen_at", "item_time", "cves", "shown_cves", "tools", "words",
        "numbers", "story_id", "pending_since", "retry_at",
    }  # fmt: skip
    assert not any("p.png" in str(value) or "alert" in str(value) for value in row.values())


def test_long_headlines_are_cut_to_300():
    (entry,) = feeds.parse(rss({"title": "x" * 500, "link": "https://example.com/"}))
    assert len(entry.headline) == 300 and entry.headline.endswith("…")


def test_atom():
    body = b"""<feed xmlns="http://www.w3.org/2005/Atom"><entry>
      <id>tag:example.com,2026:1</id><title type="html">One &amp;amp; two</title>
      <link rel="self" href="https://example.com/self"/>
      <link href="https://example.com/1"/><updated>2026-01-02T03:04:05Z</updated>
      <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Left</p><p>right
      CVE-2026-<b>1234</b></p></div></content></entry></feed>"""
    (entry,) = feeds.parse(body)
    assert entry.key == "id:tag:example.com,2026:1"
    assert entry.headline == "One & two"
    assert entry.url == "https://example.com/1"
    assert entry.snippet == "Left right CVE-2026-1234"
    assert entry.date == datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC)
    assert entry.cves == ["CVE-2026-1234"]


def test_a_cve_far_down_in_the_text(conn, sources, feed_server, known_tools, stories):
    """3a-7: it sets the urgency, the snippet still ends at 200, two items stay apart."""
    sources.feeds("a", "b")
    text = "word " * 60 + "CVE-2026-7777"
    for name, title in (("a", "Patch day at the printer makers"), ("b", "Quiet week for admins")):
        feed_server.routes[f"/{name}"] = (
            200, {}, rss({"title": title, "link": f"https://example.com/{name}",
                          "description": text}))  # fmt: skip
    feed_server.routes["/nvd"] = as_json(nvd("CVE-2026-7777", ("nvd@nist.gov", "3.1", 9.8)))
    read(conn, known_tools)
    first = stories()
    assert len(first) == 2
    for story in first:
        assert [c["id"] for c in story["cves"]] == ["CVE-2026-7777"]
        assert "security" in story["topics"]
        assert len(story["items"][0]["snippet"]) <= 200
        assert "CVE" not in story["items"][0]["snippet"]
    facts.update(conn, config.sources())
    assert {s["urgency"] for s in stories()} == {"high"}
    assert tools.load()  # the list used above is the real one


def test_block_tags_in_a_headline_become_a_space():
    titles = ["Redis<br>Patch", "<p>One</p><p>Two</p>", "<ul><li>A</li><li>B</li></ul>",
              "<div>Up</div>Down", "Co<b>de</b>"]  # fmt: skip
    entries = feeds.parse(rss(*[item(n) | {"title": title} for n, title in enumerate(titles)]))
    assert [e.headline for e in entries] == ["Redis Patch", "One Two", "A B", "Up Down", "Code"]


def test_every_cve_is_kept(conn, sources, feed_server, known_tools, stories):
    sources.feeds("a")
    cves = [f"CVE-2026-{n}" for n in range(9000, 10500)]
    feed_server.routes["/a"] = (200, {}, rss(item(1, description="x " + " ".join(cves))))
    read(conn, known_tools)
    (story,) = stories()
    assert {c["id"] for c in story["cves"]} == set(cves)


# Rule 6: release posts. The headlines are real, the texts are made up.

RELEASE = "Kubernetes v1.38: The Lotus of the Heart"
DEEP = "x" * 250 + " This also ends the story of CVE-2025-1974."


@pytest.mark.parametrize(
    ("headline", "topic", "kept"),
    [
        (RELEASE, "cloud", []),
        (RELEASE, "security", ["CVE-2025-1974"]),  # a security feed
        ("Kubernetes v1.38.1 is out", "cloud", ["CVE-2025-1974"]),  # a patch release
        ("Flaw in Kubernetes 1.38 lets pods out", "cloud", ["CVE-2025-1974"]),  # a warning
        ("A look back at Kubernetes", "cloud", ["CVE-2025-1974"]),  # no version
    ],
)
def test_old_holes_in_a_release_post(
    conn, sources, feed_server, known_tools, stories, headline, topic, kept
):
    sources.feeds("a")
    sources["news"][0]["topic"] = topic
    sources.save()
    post = {"title": headline, "link": "https://example.com/post", "description": DEEP}
    feed_server.routes["/a"] = (200, {}, rss(post))
    read(conn, known_tools)
    (story,) = stories()
    assert [c["id"] for c in story["cves"]] == kept
    if not kept:
        assert story["urgency"] == "news"


@pytest.mark.parametrize(
    "fields",
    [
        {"title": RELEASE + " CVE-2025-1974"},
        {"title": RELEASE, "description": "Fixes CVE-2025-1974."},
    ],
)
def test_a_release_post_that_shows_a_hole_keeps_its_holes(
    conn, sources, feed_server, known_tools, stories, fields
):
    sources.feeds("a")
    feed_server.routes["/a"] = (200, {}, rss({"link": "https://example.com/post", **fields}))
    read(conn, known_tools)
    (story,) = stories()
    assert [c["id"] for c in story["cves"]] == ["CVE-2025-1974"]


@pytest.mark.parametrize(
    "headline",
    [
        "Kubernetes 1.38 clusters are vulnerable to takeover, upgrade today",
        "Linux 7.1 kernels open to root takeover",
        "Kubernetes v1.38 fixes actively abused RCE",
        "PostgreSQL 18.7, 17.12 and 16.16 released",  # for PostgreSQL these are patch releases
    ],
)
def test_a_warning_is_not_taken_for_a_release_post(
    conn, sources, feed_server, known_tools, stories, headline
):
    sources.feeds("a")
    cve = f"CVE-{datetime.now(UTC).year}-55555"
    body = "x" * 250 + f" Upgrade now, this fixes {cve}."
    post = {"title": headline, "link": "https://example.com/post", "description": body}
    feed_server.routes["/a"] = (200, {}, rss(post))
    read(conn, known_tools)
    (story,) = stories()
    assert [c["id"] for c in story["cves"]] == [cve]


def test_a_release_post_keeps_the_holes_of_its_year(
    conn, sources, feed_server, known_tools, stories
):
    sources.feeds("a")
    new = f"CVE-{datetime.now(UTC).year}-55555"
    post = {"title": RELEASE, "link": "https://example.com/post", "description": DEEP + " " + new}
    feed_server.routes["/a"] = (200, {}, rss(post))
    read(conn, known_tools)
    (story,) = stories()
    assert [c["id"] for c in story["cves"]] == [new]


def test_without_a_date_the_year_first_seen_counts(conn, sources, feed_server, known_tools):
    sources.feeds("a")
    post = {"title": RELEASE, "link": "https://example.com/post", "description": DEEP}
    feed_server.routes["/a"] = (200, {}, rss(post))
    read(conn, known_tools)
    conn.execute("UPDATE items SET first_seen_at = '2025-06-01'")
    read(conn, known_tools)
    assert conn.execute("SELECT cves FROM items").fetchone()["cves"] == ["CVE-2025-1974"]


def test_a_release_post_in_january_keeps_the_holes_of_the_year_before(known_tools):
    text = DEEP + " Also CVE-2024-55555 and CVE-2026-55555."
    post = {
        "title": RELEASE,
        "link": "https://example.com/post",
        "description": text,
        "pubDate": "Sat, 10 Jan 2026 12:00:00 GMT",
    }
    entries = feeds.parse(rss(post))
    feeds.drop_background_cves(entries, known_tools, {})
    # CVE-2024 and older are background in January 2026, those of 2025 are not.
    assert entries[0].cves == ["CVE-2025-1974", "CVE-2026-55555"]
