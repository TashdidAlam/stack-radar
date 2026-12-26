"""3a-13, 3a-14 and 3a-22: broken feeds, the 30 minutes and the single run."""

import gzip
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest
from feedserver import rss

from common import download
from fetcher.run import run_once

SERVICES = Path(__file__).parents[1]
GOOD = (200, {}, rss({"title": "A healthy item", "link": "https://example.com/ok"}))
ENTITIES = b"""<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY a "aaaaaaaaaa">
<!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><rss><channel><item><title>&b;</title>
<link>https://example.com/x</link></item></channel></rss>"""


def endless(handler):
    handler.send_response(200)
    handler.end_headers()
    while True:
        handler.wfile.write(b"<item>" * 10_000)


def trickle(handler):
    handler.send_response(200)
    handler.end_headers()
    for _ in range(100):
        handler.wfile.write(b" ")
        time.sleep(0.1)


def redirect(to):
    return (302, {"Location": to}, b"")


BROKEN = {
    "no answer": (lambda h: time.sleep(3), "timeout"),
    "slow drip": (trickle, "timeout"),
    "500": ((500, {}, b"oops"), "http_error"),
    "endless": (endless, "too_large"),
    "11 MB": ((200, {}, b"x" * (11 * 1024 * 1024)), "too_large"),
    "gzip bomb": (
        (200, {"Content-Encoding": "gzip"}, gzip.compress(b"x" * (50 * 1024 * 1024))),
        "too_large",
    ),
    "HTML": ((200, {}, b"<!DOCTYPE html><html><body><p>Hi<br></body></html>"), "unreadable"),
    "other XML": ((200, {}, b"<sitemap/>"), "unreadable"),
    "empty": ((200, {}, rss()), "empty"),
    "entities": ((200, {}, ENTITIES), "unreadable"),
    "private address": (redirect("http://10.0.0.1/feed"), "blocked_address"),
    "other loopback": (redirect("http://127.0.0.2:1/feed"), "blocked_address"),
    "file address": (redirect("file:///etc/passwd"), "blocked_address"),
    "redirect loop": (redirect("/broken"), "too_many_redirects"),
}


@pytest.mark.parametrize("case", BROKEN)
def test_a_broken_source(client, sources, feed_server, known_tools, stories, monkeypatch, case):
    route, reason = BROKEN[case]
    monkeypatch.setattr(download, "TIMEOUT", 1.5)
    sources.feeds("broken", "healthy")
    feed_server.routes.update({"/broken": route, "/healthy": GOOD})
    run_once(known_tools)
    states = {s["id"]: s for s in client.get("/api/sources").json()["sources"]}
    assert (states["broken"]["state"], states["broken"]["failure"]) == ("failed", reason)
    assert states["healthy"]["state"] == "ok"
    assert [s["items"][0]["headline"] for s in stories()] == ["A healthy item"]


def test_a_source_that_cannot_be_reached(client, sources, known_tools):
    sources.feeds("gone")
    sources["news"][0]["url"] = "http://127.0.0.1:1/feed"
    sources.save()
    run_once(known_tools)
    gone = client.get("/api/sources").json()["sources"][0]
    assert (gone["state"], gone["failure"]) == ("failed", "unreachable")


def test_three_redirects_are_followed(conn, sources, feed_server, known_tools):
    sources.feeds("a")
    feed_server.routes.update(
        {"/a": redirect("/1"), "/1": redirect("/2"), "/2": redirect("/3"), "/3": GOOD}
    )
    run_once(known_tools)
    assert conn.execute("SELECT count(*) AS n FROM items").fetchone()["n"] == 1


def test_30_minutes_and_what_the_server_said(conn, sources, feed_server, known_tools):
    sources.feeds("a")
    feed_server.routes["/a"] = (
        200,
        {"ETag": '"v1"', "Last-Modified": "Mon, 05 Jan 2026 10:00:00 GMT"},
        GOOD[2],
    )
    run_once(known_tools)
    run_once(known_tools)  # a new process after a restart does the same
    assert feed_server.paths().count("/a") == 1
    conn.execute("UPDATE sources SET not_before = not_before - interval '29 minutes'")
    run_once(known_tools)
    assert feed_server.paths().count("/a") == 1
    conn.execute("UPDATE sources SET not_before = not_before - interval '1 minute'")
    feed_server.routes["/a"] = (304, {}, b"")
    run_once(known_tools)
    requests = [headers for path, headers, _ in feed_server.log if path == "/a"]
    assert len(requests) == 2
    assert requests[1]["If-None-Match"] == '"v1"'
    assert requests[1]["If-Modified-Since"] == "Mon, 05 Jan 2026 10:00:00 GMT"
    row = conn.execute("SELECT state, etag FROM sources WHERE id = 'a'").fetchone()
    assert (row["state"], row["etag"]) == ("ok", '"v1"')


def test_a_failed_read_also_waits(sources, feed_server, database, known_tools):
    sources.feeds("a")
    run_once(known_tools)
    run_once(known_tools)
    assert feed_server.paths().count("/a") == 1


def once(**env):
    return subprocess.Popen(
        [sys.executable, "-m", "fetcher", "--once"],
        cwd=SERVICES,
        env=os.environ | env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )


def test_one_run_ends_with_0_also_if_a_source_failed(sources, feed_server, database):
    sources.feeds("broken", "healthy")
    feed_server.routes["/healthy"] = GOOD
    run = once()
    output = run.communicate(timeout=60)[0]
    assert run.returncode == 0, output
    assert "broken failed" in output


def test_one_run_fails_if_the_database_is_off(sources, database):
    run = once(DATABASE_URL="postgresql://nobody:x@127.0.0.1:1/none")
    run.communicate(timeout=60)
    assert run.returncode != 0


def test_two_runs_at_once_read_nothing_twice(sources, feed_server, database):
    sources.feeds("a", "b", "c")
    for name in "abc":
        feed_server.routes[f"/{name}"] = GOOD
    runs = [once(), once()]
    for run in runs:
        output = run.communicate(timeout=60)[0]
        assert run.returncode == 0, output
    feeds = [p for p in feed_server.paths() if p in ("/a", "/b", "/c")]
    assert sorted(feeds) == ["/a", "/b", "/c"]
