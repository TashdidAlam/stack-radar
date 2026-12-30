"""Step 7 of 2.0: the attack test of the whole app and the public link."""

import json
import re
import time
from pathlib import Path

import pytest
import yaml

from api.export import export
from common import config
from fetcher import feeds, status
from fetcher.run import clean_up, store_incidents
from matcher.__main__ import once
from tests.test_api import fits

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


def test_every_public_source_is_one_of_the_portal():
    every = {s["id"] for kind in config.LISTS for s in config.BRIEF[kind]}
    assert config.PUBLIC <= every


def test_the_public_run_reads_only_what_may_be_published(monkeypatch):
    monkeypatch.delenv("SOURCES_FILE", raising=False)
    monkeypatch.setenv("PUBLIC_ONLY", "1")
    public = config.sources()
    read = {s["id"] for kind in config.LISTS for s in public[kind]}
    assert read == config.PUBLIC
    # Their terms forbid it or could not be read (docs/spec.md, rule 70).
    assert not read & {"bleepingcomputer", "aws-whats-new", "azure-updates", "aws-status"}
    assert public["cisa"] == config.BRIEF["cisa"]
    monkeypatch.delenv("PUBLIC_ONLY")
    assert config.sources() is config.BRIEF


def _sources_of_a_public_run(sources, monkeypatch):
    sources.feeds("krebs", "a")
    sources["news"][1]["notices"] = "azure"
    sources["status"] = [
        {"id": i, "name": i, "kind": "statuspage", "url": "https://x.example/"}
        for i in ("github-status", "aws-status")
    ]
    sources.save()
    monkeypatch.setenv("PUBLIC_ONLY", "1")


@pytest.fixture
def public(sources, monkeypatch, database, conn):
    """A database of the public run, which had a website that is not on the list any more."""
    _sources_of_a_public_run(sources, monkeypatch)
    return conn


def test_the_data_file_holds_no_article_text(public, put, known_tools):
    put("krebs", "Flaw in Kubernetes, CVE-2026-1111", "Words of the article.")
    incident = status.Incident(
        "0123456789abcdef",
        "Problem",
        "https://x.example/1",
        "Words of the provider.",
        "open",
        None,
        _now(),
    )
    store_incidents(public, "github-status", [incident])
    once(known_tools, config.sources(), 5)
    data = export()
    text = json.dumps(data)
    fits(json.loads(text), {"$ref": "#/components/schemas/PublicFile"})
    assert "Words of the" not in text
    assert [s["items"][0]["headline"] for s in data["stories"]] == [
        "Flaw in Kubernetes, CVE-2026-1111"
    ]
    assert [p["id"] for p in data["providers"]] == ["github-status"]
    assert data["left_out"]["news"] == ["A"]
    assert data["left_out"]["notices"] == ["A"]
    assert [p["id"] for p in data["left_out"]["status"]] == ["aws-status"]


def test_nothing_is_published_from_a_website_that_left_the_list(public, put, known_tools):
    put("a", "Flaw in Kubernetes")
    once(known_tools, config.sources(), 5)
    with pytest.raises(SystemExit, match="not for the public page: a"):
        export()
    # The next run deletes what it stored.
    clean_up(public)
    assert export()["stories"] == []


def test_one_run_of_the_matcher_ends(database, conn, put, known_tools, sources):
    for number in range(20):
        put("a", f"Headline number {number} about Redis")
    start = time.monotonic()
    once(known_tools, config.sources(), 60)
    assert time.monotonic() - start < 30
    assert conn.execute("SELECT count(*) AS n FROM items WHERE story_id IS NULL").fetchone() == {
        "n": 0
    }


def _now():
    from datetime import UTC, datetime

    return datetime.now(UTC)


def test_the_job_that_reads_the_websites_cannot_publish():
    workflow = yaml.safe_load((ROOT / ".github" / "workflows" / "publish.yml").read_text())
    assert workflow["permissions"] == {}
    collect, publish = workflow["jobs"]["collect"], workflow["jobs"]["publish"]
    assert collect["permissions"] == {"contents": "read"}
    assert "environment" not in collect
    assert publish["permissions"]["pages"] == "write"
    # Nothing runs until the owner switches it on.
    assert "vars.PUBLIC_LINK == 'on'" in collect["if"] and publish["needs"] == "collect"
    # The publishing job runs nothing that read the websites.
    assert "publish-collect" not in json.dumps(publish) and "docker" not in json.dumps(publish)


def test_every_action_is_pinned_to_a_full_commit():
    for workflow in (ROOT / ".github" / "workflows").glob("*.yml"):
        for used in re.findall(r"uses:\s*(\S+)", workflow.read_text()):
            assert used.startswith("./") or re.search(r"@[0-9a-f]{40}$", used), used
