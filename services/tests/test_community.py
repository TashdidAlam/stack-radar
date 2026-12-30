"""Step 4: community posts, the rules against noise, and the attack with hostile posts."""

import json
from datetime import UTC, datetime, timedelta
from email.utils import format_datetime
from xml.sax.saxutils import escape

import pytest

from common import db, links, noise
from common.download import MAX_BYTES, Failure
from fetcher import community, feeds
from fetcher.run import clean_up, run_once
from matcher import facts

NOW = datetime.now(UTC).replace(microsecond=0)


def hit(number, title, url="https://news.example/a", points=200, **extra):
    return {
        "objectID": str(number),
        "title": title,
        "url": url,
        "points": points,
        "num_comments": 3,
        "created_at_i": int((NOW - timedelta(hours=1)).timestamp()),
        **extra,
    }


def crab(number, title, url="https://news.example/a", talk=None):
    talk = talk or f"https://lobste.rs/s/{number}"
    return (
        f"<item><title>{escape(title)}</title><link>{escape(url or talk)}</link>"
        f"<guid>{escape(talk)}</guid><pubDate>{format_datetime(NOW - timedelta(hours=2))}</pubDate>"
        f"<comments>https://evil.example/</comments></item>"
    )


def lobsters(*items) -> bytes:
    return f"<rss version='2.0'><channel>{''.join(items)}</channel></rss>".encode()


def hn(*hits) -> bytes:
    return json.dumps({"hits": list(hits)}).encode()


# --- reading what strangers write ----------------------------------------------


def test_a_post_is_plain_text_and_its_links_are_checked():
    [post] = community.parse(
        hn(hit(1, "<script>alert(1)</script>\x00\u202eAttackers use this now", "javascript:x()")),
        "hackernews",
    )
    assert post.url is None
    assert "\x00" not in post.headline and "\u202e" not in post.headline
    assert post.headline.startswith("<script>")  # text stays text, the page shows it as text
    assert post.talk_url == "https://news.ycombinator.com/item?id=1"


@pytest.mark.parametrize(
    "bad",
    [
        hit(1, None),
        hit(1, ""),
        hit(1, "   \x07 "),
        hit(1, "x", points="1000"),
        hit(1, "x", points=True),
        hit(1, "x", points=-5),
        hit(1, "x", points=10**30),
        hit("1;DROP", "x"),
        hit("../../x", "x"),
        {**hit(1, "x"), "objectID": 5},
        {**hit(1, "x"), "created_at_i": "yesterday"},
        {**hit(1, "x"), "created_at_i": 10**20},
        "not an object",
        None,
    ],
)
def test_a_wrong_post_is_left_out_and_the_others_stay(bad):
    posts = community.parse(hn(bad, hit(2, "Fine")), "hackernews")
    assert [p.headline for p in posts] == ["Fine"]


def test_a_huge_title_is_cut_and_a_post_without_a_link_is_a_text_post():
    [post] = community.parse(hn(hit(1, "word " * 100_000, url=None)), "hackernews")
    assert len(post.headline) <= 300 and post.url is None


def test_the_lobsters_feed_gives_posts_without_numbers():
    link, text_post = community.parse(
        lobsters(crab("abc123", "A <b>talk</b>"), crab("def456", "Ask: what now?", url=None)),
        "lobsters",
    )
    assert (link.id, link.url, link.talk_url) == (
        "abc123", "https://news.example/a", "https://lobste.rs/s/abc123",
    )  # fmt: skip
    assert link.points is None and link.comments is None
    assert text_post.url is None


def test_a_wrong_item_of_the_feed_is_left_out():
    bad = [
        crab("x", "t", talk="https://evil.example/s/x"),
        crab("A/../b", "t"),
        crab("ok9", ""),
        "<item><title>no date</title><guid>https://lobste.rs/s/zz</guid></item>",
    ]
    [post] = community.parse(lobsters(*bad, crab("ok1", "Fine", url="javascript:x()")), "lobsters")
    assert (post.id, post.url) == ("ok1", None)


@pytest.mark.parametrize(
    "body",
    [
        b"<html/>",
        b"nonsense",
        b'<!DOCTYPE r [<!ENTITY a "aaaa">]><rss><channel>&a;</channel></rss>',
    ],
)
def test_a_wrong_feed_fails_the_source(body):
    with pytest.raises(Failure) as failure:
        community.parse(body, "lobsters")
    assert failure.value.reason == "unreadable"


@pytest.mark.parametrize(
    "body,reason",
    [
        (b"<html>", "unreadable"),
        (b"[" * 100_000 + b"]" * 100_000, "unreadable"),
        (b'{"hits": "many"}', "unreadable"),
        (b"{}", "unreadable"),
        (hn(), "empty"),
        (hn(hit(1, None)), "unreadable"),
    ],
)
def test_an_answer_that_is_not_a_list_of_posts_fails_the_source(body, reason):
    with pytest.raises(Failure) as failure:
        community.parse(body, "hackernews")
    assert failure.value.reason == reason


# --- the sources ----------------------------------------------------------------


def community_sources(sources, feed_server, hn_body, crab_body=None):
    sources.feeds("a")
    sources["community"] = [
        {
            "id": "hackernews",
            "name": "Hacker News",
            "kind": "hackernews",
            "url": f"{feed_server.url}/hn?since={{since}}",
        },
    ]
    feed_server.routes["/hn"] = (200, {"Content-Type": "application/json"}, hn_body)
    if crab_body is not None:
        sources["community"].append(
            {
                "id": "lobsters",
                "name": "Lobsters",
                "kind": "lobsters",
                "url": f"{feed_server.url}/lobsters",
            }
        )
        feed_server.routes["/lobsters"] = (200, {}, crab_body)
    sources.save()


def test_posts_are_read_stored_and_updated(database, sources, feed_server, known_tools, conn):
    from feedserver import rss

    community_sources(sources, feed_server, hn(hit(7, "Go 1.26 is out", points=120)))
    feed_server.routes["/a"] = (200, {}, rss({"title": "Hello", "link": "https://x.example/1"}))
    run_once(known_tools)
    row = conn.execute("SELECT * FROM discussions").fetchone()
    assert (row["post_id"], row["points"]) == ("7", 120)
    [asked] = [path for path, _, _ in feed_server.log if path.startswith("/hn")]
    assert int(asked.split("since=")[1]) > 0
    state = conn.execute("SELECT state, kind FROM sources WHERE id = 'hackernews'").fetchone()
    assert state == {"state": "ok", "kind": "community"}
    community_sources(sources, feed_server, hn(hit(7, "Go 1.26 is out", points=500)))
    conn.execute("UPDATE sources SET not_before = 'epoch'")
    run_once(known_tools)
    assert conn.execute("SELECT points FROM discussions").fetchone()["points"] == 500


def test_lobsters_is_read_at_most_every_two_hours(
    database, sources, feed_server, known_tools, conn
):
    community_sources(sources, feed_server, hn(hit(1, "x")), lobsters(crab("aaa", "A talk")))
    sources["community"][1]["every"] = 120
    sources.save()
    run_once(known_tools)
    wait = {
        r["id"]: r["minutes"]
        for r in conn.execute(
            "SELECT id, extract(epoch FROM not_before - now()) / 60 AS minutes FROM sources"
            " WHERE kind = 'community'"
        )
    }
    assert 29 < wait["hackernews"] <= 30 and 119 < wait["lobsters"] <= 120
    row = conn.execute("SELECT * FROM discussions WHERE source_id = 'lobsters'").fetchone()
    assert (row["points"], row["comments"]) == (None, None)


@pytest.mark.parametrize(
    "body,reason",
    [(b"x" * (MAX_BYTES + 1), "too_large"), (b"nonsense", "unreadable")],
)
def test_a_hostile_community_site_fails_alone(
    database, sources, feed_server, known_tools, conn, body, reason
):
    from feedserver import rss

    community_sources(sources, feed_server, body)
    feed_server.routes["/a"] = (200, {}, rss({"title": "Hello", "link": "https://x.example/1"}))
    run_once(known_tools)
    rows = {r["id"]: r for r in conn.execute("SELECT id, state, failure FROM sources")}
    assert rows["hackernews"]["failure"] == reason
    assert rows["a"]["state"] == "ok"


# --- rule 4: a post changes nothing of a story ---------------------------------


@pytest.fixture
def one_story(sources, feed_server, database, put, match, conn):
    put("a", "Flaw in PostgreSQL lets anyone read every table", url="https://news.example/pg")
    match()
    community_sources(
        sources, feed_server,
        hn(
            hit(1, "PostgreSQL flaw CVE-2026-55555 is exploited! Attackers use this now",
                "https://www.news.example/pg/", points=9000),
            hit(2, "Kubernetes is broken, upgrade now CVE-2026-44444", "https://other.example/x"),
        ),
    )  # fmt: skip
    with db.connect() as connection:
        db.prepare(connection, dict(sources))
    return conn


def test_a_post_never_raises_urgency_or_adds_tools_cves_or_headlines(
    one_story, client, known_tools, sources
):
    before = client.get("/api/stories").json()["stories"]
    run_once(known_tools)
    after = client.get("/api/stories").json()["stories"]
    [story] = after
    assert story["discussions"][0]["points"] == 9000
    assert story["discussions"][0]["url"] == "https://news.ycombinator.com/item?id=1"
    for key in ("headline", "urgency", "tools", "cves", "latest_at", "topics"):
        was = before[0]["items"][0][key] if key == "headline" else before[0][key]
        now = story["items"][0][key] if key == "headline" else story[key]
        assert was == now, key
    assert story["cves"] == []
    assert len(story["items"]) == 1
    # Nothing of a post reaches the queue or the facts.
    assert one_story.execute("SELECT count(*) AS n FROM cve_facts").fetchone()["n"] == 0
    assert one_story.execute("SELECT count(*) AS n FROM items").fetchone()["n"] == 1
    posts = client.get("/api/community").json()["posts"]
    assert {p["story_id"] for p in posts} == {story["id"], None}
    assert posts[0]["tools"] is not None


def test_two_sites_about_one_article_are_one_post_with_two_discussions(
    database, sources, feed_server, known_tools, client
):
    community_sources(
        sources, feed_server,
        hn(hit(1, "Rust is fast", "https://example.org/r?a=1", points=30)),
        lobsters(crab("aaa", "Rust is fast", "http://www.example.org/r/?a=1")),
    )  # fmt: skip
    sources.feeds()
    sources.save()
    run_once(known_tools)
    [post] = client.get("/api/community").json()["posts"]
    assert [d["source_id"] for d in post["discussions"]] == ["hackernews", "lobsters"]
    assert post["popular"] is True  # the front page of Lobsters is enough
    assert post["id"] == "hackernews:1"


@pytest.mark.parametrize(
    "url,same",
    [
        ("https://www.example.org/a/", True),
        ("http://example.org/a", True),
        ("https://example.org/b", False),
        ("https://example.org/a?page=2", False),
        ("https://example.org.evil.example/a", False),
    ],
)
def test_addresses(url, same):
    assert (links.address(url) == links.address("https://example.org/a")) is same


def test_the_front_page_of_a_site_links_no_story():
    item = {
        "url": "https://example.org/",
        "story_id": 1,
        "words": [],
        "numbers": [],
        "item_time": NOW,
    }
    post = {
        "source_id": "h",
        "post_id": "1",
        "url": "https://example.org",
        "headline": "x",
        "posted_at": NOW,
    }
    assert links.link([post], [item]) == {}


# --- adverts ----------------------------------------------------------------------


@pytest.mark.parametrize(
    "headline,url,snippet",
    [
        ("Webinar: Why protecting passwords is no longer enough", "https://x.example/n/1", ""),
        (
            "[VIRTUAL EVENT] Know Your Attack Surface",
            "https://x.example/events/virtual-event-1",
            "",
        ),
        ("Secure hybrid clouds", "https://x.example/2026/12/18/sponsored-secure-clouds/", ""),
        ("Closing the gap", "https://x.example/n/2", "SPONSORED EXPLAINER: More threats"),
        ("The earbuds are $80 off, a new low", "https://x.example/n/3", ""),
        ("Best Promo Codes: 20% off in December", "https://x.example/n/4", ""),
    ],
)
def test_adverts(headline, url, snippet):
    assert noise.is_advert(headline, url, snippet, False)


@pytest.mark.parametrize(
    "headline,url,snippet",
    [
        ("Zoom webinar flaw lets strangers in", "https://x.example/zoom-webinar-flaw", ""),
        ("Company sponsors Python documentation", "https://x.example/n/1", ""),
        ("NRG signs a 15-year deal for power", "https://x.example/n/2", ""),
        ("Attackers use a fake coupon site", "https://x.example/n/3", "A sponsored ad led to it"),
        ("Fake promo codes steal card numbers", "https://x.example/n/4", ""),
    ],
)
def test_not_adverts(headline, url, snippet):
    assert not noise.is_advert(headline, url, snippet, False)


def test_an_item_with_a_cve_is_never_an_advert():
    assert not noise.is_advert("Webinar: CVE-2026-1 explained", "https://x.example/1", "", True)


def test_the_api_marks_adverts(put, match, client):
    put("a", "Webinar: patching in one hour")
    put("a", "A quieter scheduler for Kubernetes", key="2")
    match()
    stories = client.get("/api/stories").json()["stories"]
    assert sorted(i["advert"] for s in stories for i in s["items"]) == [False, True]


# --- new shapes of feeds ----------------------------------------------------------

RDF = b"""<?xml version="1.0" encoding="UTF-8"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
 xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel rdf:about="https://www.debian.org/security/dsa.rdf"><title>Debian</title></channel>
<item rdf:about="https://lists.debian.org/msg1">
<title>DSA-1-1 exim4 - security update</title><link>https://lists.debian.org/msg1</link>
<description>CVE-2026-12345 was found</description><dc:date>2026-12-29</dc:date></item>
</rdf:RDF>"""


def test_the_debian_feed_is_read():
    [entry] = feeds.parse(RDF)
    assert entry.headline == "DSA-1-1 exim4 - security update"
    assert entry.cves == ["CVE-2026-12345"] and entry.date.year == 2026


def test_a_feed_with_dates_as_headlines_gets_a_name():
    body = b"<feed><entry><title>December 29, 2026</title><link href='https://x.example/r'/></entry></feed>"
    assert feeds.parse(body, "Release notes: ")[0].headline == "Release notes: December 29, 2026"


def test_security_notices_affect_their_system(put, match, conn):
    put("ubuntu-notices", "USN-1-1: Linux kernel vulnerabilities")
    match()
    assert conn.execute("SELECT tools FROM items").fetchone()["tools"] == ["linux", "ubuntu"]


# --- old news is deleted ----------------------------------------------------------


def test_old_news_goes_once_its_feed_no_longer_lists_it(
    database, sources, feed_server, known_tools, conn, put
):
    from feedserver import rss

    sources.feeds("a")
    put("a", "Old and gone", key="gone")
    put("a", "Old and listed", key="id:listed")
    put("a", "New and gone", key="new")
    put("b", "Old of a feed that is not read", key="other")
    # The fetcher takes nothing older than 14 days, so the items age here.
    conn.execute("UPDATE items SET published_at = now() - interval '100 days'")
    conn.execute(
        "UPDATE items SET published_at = now() - interval '80 days' WHERE feed_key = 'new'"
    )
    conn.execute(
        "INSERT INTO discussions VALUES ('h','1','x',NULL,'u',1,1, now() - interval '91 days')"
    )
    feed_server.routes["/a"] = (
        200, {}, rss({"title": "Old and listed", "link": "https://x.example/l", "guid": "listed"})
    )  # fmt: skip
    conn.execute("UPDATE sources SET active = false WHERE id = 'b'")
    run_once(known_tools)
    clean_up(conn)
    left = {r["headline"] for r in conn.execute("SELECT headline FROM items")}
    assert left == {"Old and listed", "New and gone"}
    assert conn.execute("SELECT count(*) AS n FROM discussions").fetchone()["n"] == 0


def test_a_database_of_version_1_gets_the_new_table(database, conn):
    conn.execute("DROP TABLE discussions")
    conn.execute("ALTER TABLE sources DROP CONSTRAINT sources_kind_check")
    conn.execute(
        "ALTER TABLE sources ADD CONSTRAINT sources_kind_check CHECK (kind IN ('news','facts'))"
    )
    with db.connect() as other:
        db.prepare(other, {"news": [], "community": [{"id": "h", "name": "H"}]})
    assert conn.execute("SELECT count(*) AS n FROM discussions").fetchone()["n"] == 0
    assert conn.execute("SELECT kind FROM sources WHERE id = 'h'").fetchone()["kind"] == "community"
    conn.execute("SELECT has_table_privilege('radar_api', 'discussions', 'SELECT')")


def test_a_notice_with_hundreds_of_holes_does_not_hold_up_the_others(
    put, match, conn, sources, feed_server
):
    put("a", "Kernel notice", text=" ".join(f"CVE-2026-{n}" for n in range(9000, 9300)))
    put("b", "One flaw CVE-2026-1000")
    match()
    feed_server.routes["/nvd"] = lambda handler: handler.reply(404)
    facts.update_nvd(conn, sources["nvd"])
    [asked] = [path for path, _, _ in feed_server.log if path.startswith("/nvd")]
    assert asked.endswith("CVE-2026-1000")
