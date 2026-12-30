"""3a-9 end to end, 3a-10, 3a-11, 3a-12 and 3a-17 from the source to the api."""

from datetime import UTC, date, datetime, timedelta

import pytest
from conftest import as_json, eol, nvd, release

from common import config, tools
from fetcher.run import run_once
from matcher import facts

CVE = "CVE-2026-4242"


def kev(*cves):
    return as_json(
        {
            "vulnerabilities": [
                {"cveID": c, "dateAdded": "2026-03-04"} for c in (*cves, "CVE-2000-1")
            ]
        }
    )


def epss(value):
    return as_json({"data": [{"cve": CVE, "epss": str(value)}]})


def update(conn):
    facts.update(conn, config.sources())


def later(conn):
    """As if every waiting time had passed."""
    conn.execute("UPDATE sources SET not_before = 'epoch'")
    conn.execute("UPDATE cve_facts SET nvd_next = 'epoch', epss_next = 'epoch'")


@pytest.fixture
def story(put, stories):
    put("a", f"Router flaw {CVE}")
    stories()

    def story():
        (only,) = stories()
        return only

    return story


def test_all_sources_off_then_back(conn, feed_server, story):
    update(conn)  # every address answers 404
    first = story()
    assert first["urgency"] == "unknown"
    assert first["cves"][0] | {"id": CVE} == {
        "id": CVE,
        "url": f"https://nvd.nist.gov/vuln/detail/{CVE}",
        "urgency": "unknown",
        "exploited": "unknown",
        "exploited_since": None,
        "severity": "unknown",
        "cvss_score": None,
        "cvss_from": None,
        "attack_probability": None,
        "fix": {
            "read": False,
            "rejected": False,
            "source": None,
            "url": None,
            "products": [],
            "more": False,
        },
    }
    feed_server.routes.update(
        {
            "/cisa": kev(),
            "/epss": epss(0.01),
            "/nvd": as_json(nvd(CVE, ("nvd@nist.gov", "3.1", 5.0))),
        }
    )
    later(conn)
    update(conn)
    cve = story()["cves"][0]
    assert (cve["exploited"], cve["cvss_score"], cve["attack_probability"]) == ("no", 5.0, 0.01)
    assert story()["urgency"] == "lower"


@pytest.mark.parametrize("missing", ["/cisa", "/epss", "/nvd"])
def test_one_source_missing_is_never_lower(conn, feed_server, story, missing):
    feed_server.routes.update(
        {
            "/cisa": kev(),
            "/epss": epss(0.01),
            "/nvd": as_json(nvd(CVE, ("nvd@nist.gov", "3.1", 5.0))),
        }
    )
    del feed_server.routes[missing]
    update(conn)
    assert story()["urgency"] == "unknown"


def test_added_to_the_cisa_list_later(conn, feed_server, story):
    feed_server.routes["/cisa"] = kev()
    update(conn)
    assert story()["cves"][0]["exploited"] == "no"
    feed_server.routes["/cisa"] = kev(CVE)
    update(conn)
    assert story()["urgency"] == "unknown"  # the list is read every 6 hours, not before
    later(conn)
    update(conn)
    assert story()["urgency"] == "exploited"
    assert story()["cves"][0]["exploited_since"] == "2026-03-04"
    # The source stops answering: "yes" stays.
    del feed_server.routes["/cisa"]
    later(conn)
    update(conn)
    assert story()["urgency"] == "exploited"


def test_no_is_only_said_for_48_hours(conn, feed_server, story):
    feed_server.routes["/cisa"] = kev()
    update(conn)
    conn.execute("UPDATE sources SET last_success_at = now() - interval '49 hours'")
    assert story()["cves"][0]["exploited"] == "unknown"


def test_nvd_is_not_asked_before_its_time(conn, feed_server, story):
    feed_server.routes["/nvd"] = as_json(nvd(CVE, ("nvd@nist.gov", "3.1", 5.0)))
    update(conn)
    conn.execute("UPDATE sources SET not_before = 'epoch'")
    update(conn)
    assert feed_server.paths().count("/nvd") == 1
    row = conn.execute("SELECT nvd_next - now() AS wait FROM cve_facts").fetchone()
    assert timedelta(days=6, hours=23) < row["wait"] <= timedelta(days=7)


def test_an_unknown_score_is_asked_again_after_6_hours(conn, feed_server, story):
    feed_server.routes["/nvd"] = as_json({"vulnerabilities": []})
    update(conn)
    row = conn.execute("SELECT nvd_next - now() AS wait FROM cve_facts").fetchone()
    assert timedelta(hours=5) < row["wait"] <= timedelta(hours=6)


def test_an_nvd_error_is_asked_again_after_10_minutes(conn, feed_server, story):
    feed_server.routes["/nvd"] = (500, {}, b"")
    update(conn)
    row = conn.execute("SELECT nvd_next - now() AS wait FROM cve_facts").fetchone()
    assert timedelta(minutes=9) < row["wait"] <= timedelta(minutes=10)


@pytest.mark.parametrize("status", [403, 429])
def test_too_many_requests(conn, feed_server, story, status):
    feed_server.routes["/nvd"] = (status, {}, b"")
    update(conn)
    assert story()["cves"][0]["severity"] == "unknown"
    wait = conn.execute("SELECT not_before - now() AS w FROM sources WHERE id = 'nvd'").fetchone()
    assert wait["w"] > timedelta(seconds=50)
    again = conn.execute("SELECT nvd_next - now() AS w FROM cve_facts").fetchone()
    assert timedelta() < again["w"] <= timedelta(minutes=10)
    feed_server.routes["/nvd"] = as_json(nvd(CVE, ("nvd@nist.gov", "3.1", 9.8)))
    update(conn)
    assert feed_server.paths().count("/nvd") == 1
    later(conn)
    update(conn)
    assert story()["cves"][0]["severity"] == "critical"


def test_two_requests_to_nvd_are_apart(conn, put, match, feed_server):
    put("a", "Two holes CVE-2026-1111 CVE-2026-2222")
    match()
    update(conn)
    update(conn)
    assert feed_server.paths().count("/nvd") == 1


def test_support_dates(conn, client, sources, feed_server, known_tools):
    today = datetime.now(UTC).date()
    sources.feeds()
    feed_server.routes["/eol"] = eol(
        kubernetes=[
            release("1.1", released="2020-01-01", ended=True),
            release("1.2", released="2021-01-01", ends=str(today + timedelta(days=90))),
            release(
                "1.3",
                released="2022-01-01",
                latest={"name": "1.3.7", "date": "2026-02-02", "link": "https://example.com/1.3"},
            ),
        ]
    )
    run_once(known_tools)
    found = {t["id"]: t for t in client.get("/api/tools").json()["tools"]}
    kubernetes = found["kubernetes"]
    assert [(v["version"], v["support"]) for v in kubernetes["versions"]] == [
        ("1.3", "supported"),
        ("1.2", "ends_soon"),
        ("1.1", "ended"),
    ]
    newest = kubernetes["versions"][0]
    assert (newest["latest"], newest["latest_date"], newest["latest_url"]) == (
        "1.3.7",
        "2026-02-02",
        "https://example.com/1.3",
    )
    assert newest["released"] == "2022-01-01" and kubernetes["versions"][1]["latest"] is None
    assert kubernetes["support_checked_at"]
    # No answer: versions unknown, not "supported".
    assert found["python"] == {
        "id": "python",
        "name": "Python",
        "group": "languages",
        "logo": "python",
        "has_versions": True,
        "versions": [],
        "support_checked_at": None,
    }
    assert found["github"]["has_versions"] is False
    states = {s["id"]: s["state"] for s in client.get("/api/sources").json()["sources"]}
    assert states["endoflife"] == "failed"
    # The list is one request, and not more often than every 30 minutes.
    feed_server.log.clear()
    run_once(tools.load())
    assert "/eol" not in feed_server.paths()
    conn.execute("UPDATE sources SET not_before = 'epoch'")
    run_once(tools.load())
    assert feed_server.paths().count("/eol") == 1
    assert date.fromisoformat(kubernetes["versions"][1]["support_ends_on"]) > today


def test_support_rows_of_an_older_version_are_read_again(
    conn, client, sources, feed_server, known_tools
):
    sources.feeds()
    conn.execute(
        """INSERT INTO releases VALUES ('python', '[{"version": "3.9", "eol": true}]', now())"""
    )
    old = {t["id"]: t for t in client.get("/api/tools").json()["tools"]}["python"]["versions"]
    assert (old[0]["support"], old[0]["latest"]) == ("ended", None)
    feed_server.routes["/eol"] = eol(python=[release("3.14", latest={"name": "3.14.2"})])
    run_once(known_tools)
    new = {t["id"]: t for t in client.get("/api/tools").json()["tools"]}["python"]["versions"]
    assert [(v["version"], v["latest"]) for v in new] == [("3.14", "3.14.2")]


class Killed(BaseException):
    """Stands for a matcher that dies while it waits for an answer."""


WAITS = {
    "cisa": "SELECT not_before - now() AS w FROM sources WHERE id = 'cisa'",
    "epss": "SELECT epss_next - now() AS w FROM cve_facts",
    "nvd": "SELECT nvd_next - now() AS w FROM cve_facts",
}


@pytest.mark.parametrize("source", WAITS)
def test_a_request_that_never_finished_is_made_again_soon(conn, story, monkeypatch, source):
    def die(url):
        raise Killed

    monkeypatch.setattr(facts, "_json", die)
    step = getattr(facts, f"update_{source}")
    with pytest.raises(Killed):
        step(conn, config.sources()[source])
    wait = conn.execute(WAITS[source]).fetchone()["w"]
    # Long enough for a download that is still running, and not much longer.
    assert timedelta(seconds=30) < wait <= timedelta(minutes=1)


def test_an_answer_sets_the_long_wait(conn, feed_server, story):
    feed_server.routes.update({"/cisa": kev(), "/epss": epss(0.01)})
    update(conn)
    cisa = conn.execute(WAITS["cisa"]).fetchone()["w"]
    assert timedelta(hours=5, minutes=59) < cisa <= timedelta(hours=6)
    scores = conn.execute(WAITS["epss"]).fetchone()["w"]
    assert timedelta(hours=23) < scores <= timedelta(days=1)


def test_a_database_error_fails_only_endoflife(conn, client, sources, feed_server, known_tools):
    sources.feeds()
    # A NUL character can't be stored.
    feed_server.routes["/eol"] = eol(python=[release("3\u0000")], go=[release("1.26")])
    run_once(known_tools)
    found = {t["id"]: t for t in client.get("/api/tools").json()["tools"]}
    assert found["python"]["versions"] == [] and found["go"]["versions"]


@pytest.mark.parametrize("bad", ["CVE\u0000", "CVE\ud800"])
def test_a_cisa_list_that_cannot_be_stored(conn, feed_server, story, bad):
    feed_server.routes["/cisa"] = kev(CVE)
    update(conn)
    later(conn)
    feed_server.routes["/cisa"] = kev(bad)
    facts.update_cisa(conn, config.sources()["cisa"])
    row = conn.execute(
        "SELECT state, failure, not_before - now() AS w FROM sources WHERE id = 'cisa'"
    ).fetchone()
    assert (row["state"], row["failure"]) == ("failed", "unreadable")
    assert timedelta(minutes=4) < row["w"] <= timedelta(minutes=5)
    assert story()["urgency"] == "exploited"  # the list read before stays
