"""Step 5: status pages, releases and switch-off notices, hostile answers included."""

import json
from datetime import UTC, datetime, timedelta
from email.utils import format_datetime
from pathlib import Path
from xml.sax.saxutils import escape

import pytest
from conftest import as_json, eol, release
from feedserver import rss

from common import config, db
from common.download import Failure
from fetcher import notices, releases, status
from fetcher.feeds import Entry
from fetcher.run import run_once

NOW = datetime.now(UTC).replace(microsecond=0)
PAGE = "https://status.example/"
BAD = "Outage <script>alert(1)</script><img src=x onerror=alert(2)>\u202e\u200b \x7f \x9b"


def ago(**time) -> datetime:
    return NOW - timedelta(**time)


def atom(*entries: dict) -> bytes:
    """Made-up history feed. `link` becomes the address of an Atom link."""
    body = ""
    for entry in entries:
        body += "<entry>"
        for name, value in entry.items():
            if name == "link":
                body += f'<link rel="alternate" href="{escape(value, {chr(34): "&quot;"})}"/>'
            else:
                body += f"<{name}>{escape(value)}</{name}>"
        body += "</entry>"
    return f'<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">{body}</feed>'.encode()


def page_entry(n=1, word="Resolved", hours=2.0, **extra) -> dict:
    when = ago(hours=hours).isoformat()
    return {
        "id": f"tag:example,2005:Incident/{n}",
        "title": f"Problem {n}",
        "link": f"https://status.example/incidents/{n}",
        "published": when,
        "updated": when,
        "content": f"<p><small>Dec 30</small><br><strong>{word}</strong> - Text {n}.</p>",
    } | extra


def io_entry(n=1, word="Resolved", hours=2.0) -> dict:
    return {
        "id": f"https://status.example/i/{n}",
        "title": f"Problem {n}",
        "link": f"https://status.example/i/{n}",
        "updated": ago(hours=hours).isoformat(),
        "content": f"<b>Status: {word}</b><br/><br/>Text {n}.<br/><br/><b>Affected</b><ul></ul>",
    }


@pytest.mark.parametrize(
    "word, state",
    [
        ("Investigating", "open"),
        ("Identified", "open"),
        ("Monitoring", "open"),
        ("Something new", "open"),
        ("Resolved", "resolved"),
        ("Completed", "resolved"),
        ("Postmortem", "resolved"),
        ("Scheduled", "planned"),
        ("In progress", "planned"),
        ("Verifying", "planned"),
    ],
)
def test_the_states_of_a_status_page(word, state):
    (found,) = status.parse(atom(page_entry(word=word)), "statuspage", PAGE)
    assert found.state == state
    assert (found.title, found.note) == ("Problem 1", "Text 1.")


@pytest.mark.parametrize(
    "word, state",
    [
        ("Identified", "open"),
        ("Resolved", "resolved"),
        ("Complete (Sat, 05 Dec 2026 17:00:00 GMT - Sat, 05 Dec 2026 19:30:00 GMT)", "resolved"),
        ("Maintenance scheduled", "planned"),
    ],
)
def test_the_states_of_openai_and_hashicorp(word, state):
    (found,) = status.parse(atom(io_entry(word=word)), "incidentio", PAGE)
    assert (found.state, found.note, found.started_at) == (state, "Text 1.", None)


def aws_item(title, place, stamp, text="The text.") -> dict:
    return {
        "title": title,
        "link": "https://status.aws.amazon.com/",
        "pubDate": format_datetime(stamp),
        "guid": f"https://status.aws.amazon.com/#{place}_{int(stamp.timestamp())}",
        "description": text,
    }


def test_the_updates_of_aws_are_one_incident_and_the_newest_decides():
    body = rss(
        aws_item("Service disruption: errors", "ec2-us-east-1", ago(hours=5)),
        aws_item("Service is operating normally: [RESOLVED] errors", "ec2-us-east-1", ago(hours=1)),
        aws_item("Service impact: slow", "multipleservices-me-central-1", ago(days=100)),
    )
    found = status.parse(body, "aws", PAGE)
    assert [(i.state, i.title) for i in found] == [
        ("open", "Service impact: slow (me-central-1)"),
        ("resolved", "Service is operating normally: [RESOLVED] errors (us-east-1)"),
    ]
    assert found[1].started_at == ago(hours=5)


def test_an_empty_list_is_good_news_only_for_pages_that_list_what_is_open():
    empty_status = {"result": {"incidents": [], "maintenance": {"active": [], "upcoming": []}}}
    assert status.parse(rss(), "azure", PAGE) == []
    assert status.parse(rss(), "aws", PAGE) == []
    assert status.parse(json.dumps(empty_status).encode(), "statusio", PAGE) == []
    for kind, body in [("statuspage", atom()), ("incidentio", atom()), ("google", b"[]")]:
        with pytest.raises(Failure, match="empty"):
            status.parse(body, kind, PAGE)


def test_google_cloud_and_gitlab():
    google = [
        {
            "id": "a1",
            "external_desc": "Errors in London",
            "begin": ago(hours=3).isoformat(),
            "end": None,
            "modified": ago(hours=1).isoformat(),
            "uri": "incidents/a1",
            "most_recent_update": {"text": "## Summary\n**Working** on it."},
        },
        {
            "id": "a2",
            "external_desc": "Old",
            "begin": ago(days=40).isoformat(),
            "end": ago(days=39).isoformat(),
            "modified": ago(days=39).isoformat(),
            "uri": "javascript:alert(1)",
        },
    ]
    (found,) = status.parse(json.dumps(google).encode(), "google", "https://g.example/")
    assert (found.state, found.url, found.note) == (
        "open",
        "https://g.example/incidents/a1",
        "Summary Working on it.",
    )
    gitlab = {
        "result": {
            "incidents": [
                {
                    "_id": "abc123",
                    "name": "Pipelines are slow",
                    "datetime_open": ago(hours=2).isoformat(),
                    "messages": [{"details": "Looking.", "datetime": ago(hours=1).isoformat()}],
                },
                {"_id": "../../etc", "name": "bad id", "datetime_open": ago(hours=2).isoformat()},
            ],
            "maintenance": {
                "active": [],
                "upcoming": [
                    {
                        "_id": "def456",
                        "name": "Database work",
                        "datetime_planned_start": (NOW + timedelta(days=2)).isoformat(),
                        "datetime_open": ago(days=1).isoformat(),
                        "messages": [],
                    }
                ],
            },
        }
    }
    found = status.parse(json.dumps(gitlab).encode(), "statusio", "https://status.gitlab.com/")
    assert [(i.state, i.title) for i in found] == [
        ("open", "Pipelines are slow"),
        ("planned", "Database work"),
    ]
    assert found[0].url.endswith("/pages/incident/5b36dc6502d06804c08349f7/abc123")


def test_hostile_status_text_is_plain_and_links_only_http():
    body = atom(
        page_entry(
            word="Investigating",
            title=BAD + " " + "x" * 5000,
            link="javascript:alert(1)",
            content="<p><strong>Investigating</strong> - <script>boom()</script>"
            + "y" * 5000
            + "</p>",
        )
    )
    (found,) = status.parse(body, "statuspage", PAGE)
    assert found.url == PAGE  # the page instead of a script
    assert "<script" not in found.title and "onerror" not in found.title
    assert not {"\u202e", "\u200b", "\x7f", "\x9b"} & set(found.title)
    assert len(found.title) <= 300 and len(found.note) <= 200
    assert "boom" not in found.note


@pytest.mark.parametrize(
    "kind, body",
    [
        ("statuspage", b"<html><body>Not a feed</body></html>"),
        ("statuspage", atom({"title": "no date and no ID"})),
        ("aws", b"<!DOCTYPE rss [<!ENTITY a 'x'>]><rss><channel>&a;</channel></rss>"),
        ("google", b"[" * 100_000),
        ("google", b'{"not": "a list"}'),
        ("google", b'[{"id": 1, "external_desc": ["x"]}]'),
        ("statusio", b'{"result": []}'),
        ("statusio", b"null"),
        ("incidentio", b"\x00\x01\x02"),
    ],
)
def test_broken_status_answers_fail(kind, body):
    with pytest.raises(Failure):
        status.parse(body, kind, PAGE)


def test_a_page_with_thousands_of_entries_is_capped():
    body = atom(*(page_entry(n, "Investigating", 1) for n in range(3000)))
    assert len(status.parse(body, "statuspage", PAGE)) == status.MAX_INCIDENTS


def test_old_resolved_and_far_planned_work_are_left_out():
    body = atom(
        page_entry(1, hours=24 * 20),
        page_entry(
            2,
            "Scheduled",
            published=(NOW + timedelta(days=30)).isoformat(),
        ),
        page_entry(3, "Scheduled", published=(NOW + timedelta(days=3)).isoformat()),
        page_entry(4, "Investigating", hours=24 * 90),
    )
    assert sorted(i.title for i in status.parse(body, "statuspage", PAGE)) == [
        "Problem 3",
        "Problem 4",
    ]


# --- releases ---------------------------------------------------------------

REPO = "hashicorp/terraform"


def gh(n=1, tag="v1.2.3", body="", **extra) -> dict:
    return {
        "id": n,
        "tag_name": tag,
        "html_url": f"https://github.com/{REPO}/releases/tag/{tag}",
        "published_at": ago(hours=n).isoformat(),
        "draft": False,
        "prerelease": False,
        "body": body,
        "name": "<script>alert(1)</script>",
    } | extra


def parsed(*rows) -> list:
    return releases.parse(json.dumps(rows).encode(), "Terraform", REPO)


def test_a_release_is_a_headline_that_we_build():
    (first, second) = parsed(
        gh(1, "v1.17.3", "Dependency bumps"),
        gh(2, "v1.17.2", "### Security\n- Fix CVE-2026-1234\n\x00<script>"),
    )
    assert (first.headline, first.cves, first.snippet, first.topic) == (
        "Terraform v1.17.3 released",
        [],
        "",
        None,
    )
    assert second.headline == "Terraform v1.17.2 released with security fixes"
    assert (second.cves, second.topic) == (["CVE-2026-1234"], "security")


def test_drafts_pre_releases_and_false_rows_are_left_out():
    found = parsed(
        gh(1, "v2.0.0-rc.1", prerelease=True),
        gh(2, "v2.0.0", draft=True),
        gh(3, html_url="https://evil.example/releases/tag/v1.2.3"),
        gh(4, tag="v1 <b>", html_url=f"https://github.com/{REPO}/releases/tag/v1 <b>"),
        gh(5, "v1.0.0"),
        gh(6) | {"id": "6"},
        "text",
    )
    assert [e.headline for e in found] == ["Terraform v1.0.0 released"]
    assert parsed(gh(1, prerelease=True)) == []


@pytest.mark.parametrize(
    "body",
    [b"[]", b"{}", b"[1,2]", b'[{"id": 1}]', b"[" * 100_000, b"<html>"],
)
def test_broken_release_answers_fail(body):
    with pytest.raises(Failure):
        releases.parse(body, "Terraform", REPO)


# --- notices ----------------------------------------------------------------


def entry(headline, snippet="", days=1.0, key=None) -> Entry:
    return Entry(key or headline, headline, snippet, "https://e.example/", ago(days=days), [], [])


def test_the_day_of_a_notice(known_tools):
    year = NOW.year + 1
    found = notices.find_notices(
        [
            entry(
                f"Retirement: Support for Java 17 in Azure Functions ends on September 1, {year}"
            ),
            entry("Old runtime will be retired", f"It stops on 30 April {year}."),
            entry(f"Deprecation of the v1 API on {year}-03-05"),
            entry("Retirement: Something without a day", days=5),
            entry("Retirement: An old one without a day", days=200),
            entry("Retired on January 1, 2020"),
            entry("Retirement: broken day February 30, " + str(year), days=1),
            entry("Retirement: day far away, May 1, 2099", days=1),
            entry(f"Generally available: new tools for January 1, {year}"),
        ],
        known_tools,
        "azure",
    )
    days = {n.headline[:30]: n.ends_on and n.ends_on.isoformat() for n in found}
    assert days == {
        "Retirement: Support for Java 1": f"{year}-09-01",
        "Old runtime will be retired": f"{year}-04-30",
        "Deprecation of the v1 API on 2": f"{year}-03-05",
        "Retirement: Something without ": None,
        "Retirement: broken day Februar": None,
        "Retirement: day far away, May ": None,
    }
    java = next(n for n in found if "Java" in n.headline)
    assert java.tools == ["azure", "azure-functions", "java"]


# --- the whole way ----------------------------------------------------------


def gitlab_status(*incidents) -> tuple:
    return as_json(
        {
            "result": {
                "incidents": list(incidents),
                "maintenance": {"active": [], "upcoming": []},
            }
        }
    )


def test_the_answers_of_the_api(client, sources, feed_server, known_tools):
    year = NOW.year + 1
    sources.feeds()
    sources["news"] = [
        {
            "id": "notes",
            "name": "Notes",
            "topic": "cloud",
            "url": f"{feed_server.url}/notes",
            "notices": "azure",
        },
        {
            "id": "tf",
            "name": "Terraform releases",
            "topic": "cloud",
            "url": f"{feed_server.url}/tf",
            "kind": "github",
            "product": "Terraform",
            "repository": REPO,
        },
    ]
    sources["status"] = [
        {
            "id": "gitlab-status",
            "name": "GitLab",
            "kind": "statusio",
            "url": f"{feed_server.url}/gl",
        },
        {
            "id": "claude-status",
            "name": "Claude",
            "kind": "statuspage",
            "url": f"{feed_server.url}/cl",
        },
        {
            "id": "openai-status",
            "name": "OpenAI",
            "kind": "incidentio",
            "url": f"{feed_server.url}/oa",
        },
        {"id": "aws-status", "name": "AWS", "kind": "aws", "url": f"{feed_server.url}/aws"},
    ]
    sources.save()
    feed_server.routes.update(
        {
            "/notes": (
                200,
                {},
                rss(
                    {
                        "title": f"Retirement: old thing, March 1, {year}",
                        "link": "https://example.com/n",
                        "pubDate": format_datetime(ago(days=60)),
                    }
                ),
            ),
            "/tf": as_json([gh(1, "v1.17.3")]),
            "/gl": gitlab_status(
                {
                    "_id": "ab1",
                    "name": "Down",
                    "datetime_open": ago(hours=1).isoformat(),
                    "messages": [],
                }
            ),
            "/cl": (200, {}, atom(page_entry(1, "Resolved", 1))),
            "/oa": (500, {}, b"broken"),
            "/aws": (200, {}, rss()),
        }
    )
    run_once(known_tools)
    providers = {p["name"]: p for p in client.get("/api/incidents").json()["providers"]}
    assert {name: p["state"] for name, p in providers.items()} == {
        "AWS": "ok",
        "Claude": "ok",
        "GitLab": "incident",
        "OpenAI": "unknown",
    }
    assert providers["GitLab"]["incidents"][0]["stale"] is False
    assert providers["Claude"]["incidents"][0]["state"] == "resolved"
    assert providers["GitLab"]["tools"] == ["gitlab"]
    assert "amazon-eks" in providers["AWS"]["tools"] and "aws" in providers["AWS"]["tools"]
    # The notice is kept although its news item is too old for the news.
    (notice,) = client.get("/api/notices").json()["notices"]
    assert (notice["ends_on"], notice["tools"]) == (f"{year}-03-01", ["azure"])
    assert [
        i["headline"] for s in client.get("/api/stories").json()["stories"] for i in s["items"]
    ] == []


def test_a_failed_status_page_keeps_what_it_knew(client, conn, sources, feed_server, known_tools):
    sources.feeds()
    sources["status"] = [
        {
            "id": "gitlab-status",
            "name": "GitLab",
            "kind": "statusio",
            "url": f"{feed_server.url}/gl",
        }
    ]
    sources.save()
    feed_server.routes["/gl"] = gitlab_status(
        {"_id": "ab1", "name": "Down", "datetime_open": ago(hours=1).isoformat(), "messages": []}
    )
    run_once(known_tools)
    feed_server.routes["/gl"] = (500, {}, b"broken")
    conn.execute("UPDATE sources SET not_before = 'epoch'")
    run_once(known_tools)
    (provider,) = client.get("/api/incidents").json()["providers"]
    assert (provider["state"], provider["current"]) == ("incident", False)
    # Gone from the page: gone here, and then nothing is said about a page read long ago.
    feed_server.routes["/gl"] = gitlab_status()
    conn.execute("UPDATE sources SET not_before = 'epoch'")
    run_once(known_tools)
    assert client.get("/api/incidents").json()["providers"][0]["state"] == "ok"
    conn.execute("UPDATE sources SET last_success_at = now() - interval '4 hours'")
    assert client.get("/api/incidents").json()["providers"][0]["state"] == "unknown"


def test_a_database_of_step_4_is_upgraded_without_losing_data(database, sources):
    common = Path(db.__file__).parent
    with db.connect() as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
        conn.execute("GRANT USAGE ON SCHEMA public TO PUBLIC")
        for script in ("schema.sql", "discussions.sql"):
            conn.execute((common / script).read_text(encoding="utf-8"))
        conn.execute(
            """INSERT INTO sources (id, name, kind, etag, last_modified, not_before)
               VALUES ('azure-updates', 'Azure Updates', 'news', 'abc', 'yesterday',
                       now() + interval '1 hour')"""
        )
        conn.execute(
            """INSERT INTO items (source_id, feed_key, topic, headline, snippet, url)
               VALUES ('a', 'k', 'cloud', 'Kept', '', 'https://example.com/')"""
        )
        db.prepare(conn, config.sources())
        db.prepare(conn, config.sources())  # a second start changes nothing
        assert conn.execute("SELECT headline FROM items").fetchone()["headline"] == "Kept"
        assert conn.execute("SELECT count(*) AS n FROM incidents").fetchone()["n"] == 0
        assert conn.execute("SELECT count(*) AS n FROM notices").fetchone()["n"] == 0
        conn.execute("SET ROLE radar_api")
        conn.execute("SELECT * FROM incidents, notices")
        conn.execute("RESET ROLE")


def test_releases_of_the_brief_are_read_like_news(sources):
    """The addresses of the built-in list are what the brief names."""
    brief = config.BRIEF
    assert [f["repository"] for f in brief["news"] if f.get("kind") == "github"] == [
        "kubernetes/kubernetes",
        "hashicorp/terraform",
        "argoproj/argo-cd",
        "helm/helm",
        "grafana/grafana",
        "anthropics/claude-code",
        "hashicorp/terraform-provider-aws",
        "hashicorp/terraform-provider-azurerm",
    ]
    assert len(brief["status"]) == 9
    assert {s["kind"] for s in brief["status"]} <= set(status.READERS)


def test_releases_are_read_with_their_header_and_two_hours_apart(
    client, conn, sources, feed_server, known_tools
):
    sources.feeds()
    feed = next(f for f in config.BRIEF["news"] if f["id"] == "terraform-releases")
    sources["news"] = [feed | {"url": f"{feed_server.url}/tf"}]
    sources.save()
    feed_server.routes["/tf"] = as_json([gh(1, "v1.17.3", "Security fix for CVE-2026-4242")])
    feed_server.routes["/eol"] = eol(terraform=[release("1.17")])
    run_once(known_tools)
    ((_, headers, _),) = [r for r in feed_server.log if r[0] == "/tf"]
    assert headers["Accept"] == "application/vnd.github+json"
    wait = conn.execute(
        "SELECT not_before - now() AS w FROM sources WHERE id = 'terraform-releases'"
    ).fetchone()["w"]
    assert timedelta(minutes=114) < wait <= timedelta(minutes=115)
