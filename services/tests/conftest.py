"""A real PostgreSQL, emptied for every test, and a local feed server.

TEST_DATABASE_URL names a server to use (a superuser; its public schema is
dropped). Without it, a container is started with Docker.
"""

import json
import os
import subprocess
import time
import uuid
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
import yaml
from feedserver import FeedServer

from common import config, db, tools
from fetcher import feeds
from fetcher.run import store
from matcher.queue import process_one


@pytest.fixture(scope="session")
def server_url():
    if url := os.environ.get("TEST_DATABASE_URL"):
        yield url
        return
    name = f"radar-test-{uuid.uuid4().hex[:8]}"
    subprocess.run(
        ["docker", "run", "-d", "--rm", "--name", name, "-p", "127.0.0.1::5432",
         "-e", "POSTGRES_PASSWORD=test", "postgres:17-alpine"],
        check=True,
        capture_output=True,
    )  # fmt: skip
    try:
        port = subprocess.run(
            ["docker", "port", name, "5432"], check=True, capture_output=True, text=True
        ).stdout.split(":")[-1]
        url = f"postgresql://postgres:test@127.0.0.1:{port.strip()}/postgres"
        for _ in range(120):
            try:
                psycopg.connect(url, connect_timeout=2).close()
                break
            except psycopg.OperationalError:
                time.sleep(0.5)
        yield url
    finally:
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)


@pytest.fixture
def feed_server():
    server = FeedServer()
    yield server
    server.close()


@pytest.fixture
def sources(feed_server, tmp_path, monkeypatch):
    """The list of sources of a test. Change it, then call sources.save()."""

    class Sources(dict):
        def save(self):
            path.write_text(yaml.safe_dump(dict(self)))

        def feeds(self, *names):
            self["news"] = [
                {"id": n, "name": n.upper(), "topic": "cloud", "url": f"{feed_server.url}/{n}"}
                for n in names
            ]
            self.save()

    path = tmp_path / "sources.yaml"
    result = Sources(
        cisa=f"{feed_server.url}/cisa",
        epss=f"{feed_server.url}/epss?cve={{cve}}",
        nvd=f"{feed_server.url}/nvd?cveId={{cve}}",
        cve=f"{feed_server.url}/cve/{{cve}}",
        ghsa=f"{feed_server.url}/ghsa?cve_id={{cve}}",
        endoflife=f"{feed_server.url}/eol",
    )
    result.feeds("a", "b", "c")
    monkeypatch.setenv("SOURCES_FILE", str(path))
    return result


@pytest.fixture
def database(server_url, sources, monkeypatch):
    for name in list(os.environ):
        if name.lower().endswith("_proxy"):
            monkeypatch.delenv(name)
    with psycopg.connect(server_url, autocommit=True) as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
        conn.execute("GRANT USAGE ON SCHEMA public TO PUBLIC")
    monkeypatch.setenv("DATABASE_URL", server_url)
    monkeypatch.setenv("API_DB_PASSWORD", "test-api")
    with db.connect() as conn:
        db.prepare(conn, config.sources())
    return server_url


@pytest.fixture
def conn(database):
    with db.connect() as connection:
        yield connection


@pytest.fixture(scope="session")
def known_tools():
    return tools.load()


@pytest.fixture
def put(conn):
    """Store one item the way the fetcher does."""

    def put(source, headline, snippet="", hours_ago=1.0, key=None, date=..., topic="cloud",
            text="", url=None):  # fmt: skip
        if date is ...:
            date = datetime.now(UTC).replace(microsecond=0) - timedelta(hours=hours_ago)
        key = key or headline
        entry = feeds.Entry(
            key=key,
            headline=headline,
            snippet=snippet,
            url=url or f"https://example.com/{source}/{uuid.uuid5(uuid.NAMESPACE_URL, key)}",
            date=date,
            cves=feeds.find_cves(headline, snippet, text),
            shown_cves=feeds.find_cves(headline, snippet),
        )
        return store(conn, source, topic, [entry])

    return put


@pytest.fixture
def match(conn, known_tools):
    """Work through the queue, as one matcher does."""

    def match():
        while process_one(conn, known_tools):
            pass

    return match


@pytest.fixture
def client(database):
    from fastapi.testclient import TestClient

    from api.app import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


@pytest.fixture
def stories(client, match):
    """Match what is pending and return the answer of /api/stories."""

    def stories():
        match()
        response = client.get("/api/stories")
        assert response.status_code == 200, response.text
        return response.json()["stories"]

    return stories


def as_json(value) -> tuple:
    """A route of the feed server that answers with JSON."""
    return (200, {"Content-Type": "application/json"}, json.dumps(value).encode())


def eol(**products) -> tuple:
    """The whole list of endoflife.date. A keyword is a product, with "_" for "-"."""
    result = [{"name": n.replace("_", "-"), "releases": r} for n, r in products.items()]
    return as_json({"result": result})


def release(name, ends=None, ended=False, released="2024-01-01", latest=None, **more) -> dict:
    """One release line of endoflife.date."""
    return {
        "name": name, "releaseDate": released, "isEol": ended, "eolFrom": ends,
        "latest": latest, **more,
    }  # fmt: skip


def nvd(cve, *scores, status="Analyzed") -> dict:
    """An answer of NVD. Each score is (source, version, score)."""
    metrics: dict = {}
    for source, version, score in scores:
        metrics.setdefault(f"cvssMetricV{version.replace('.', '')}", []).append(
            {"source": source, "cvssData": {"version": version, "baseScore": score}}
        )
    return {"vulnerabilities": [{"cve": {"id": cve, "vulnStatus": status, "metrics": metrics}}]}
