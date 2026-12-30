"""3a-2, 3a-3, 3a-19, 3a-21 and 3a-23: the answers of the api."""

import socket
import threading
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

import psycopg
import pytest
import yaml
from conftest import as_json, eol, release
from jsonschema import Draft202012Validator
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

import api.app
from common import config, db
from fetcher.run import run_once
from matcher import facts
from matcher.queue import process_one

CONTRACT = yaml.safe_load((Path(__file__).parents[2] / "docs" / "api.yaml").read_text())


def _closed(schema):
    """The contract, and no field that it doesn't name."""
    if isinstance(schema, dict):
        result = {key: _closed(value) for key, value in schema.items()}
        if "properties" in result and result.get("type") == "object":
            result["additionalProperties"] = False
        return result
    if isinstance(schema, list):
        return [_closed(value) for value in schema]
    return schema


def check(response, path, status=None):
    """The answer is one the contract allows for this path and status."""
    status = status or response.status_code
    assert response.status_code == status, response.text
    described = CONTRACT["paths"][path]["get"]["responses"][str(status)]
    if "$ref" in described:
        described = CONTRACT["components"]["responses"][described["$ref"].rsplit("/", 1)[1]]
    return fits(response.json(), described["content"]["application/json"]["schema"])


def fits(body, schema):
    """The body matches a schema of the contract."""
    schema = _closed(schema)
    document = Resource(contents=_closed(CONTRACT), specification=DRAFT202012)
    registry = Registry().with_resource("urn:contract", document)

    def absolute(node):
        if isinstance(node, dict):
            return {k: "urn:contract" + v if k == "$ref" else absolute(v) for k, v in node.items()}
        return [absolute(v) for v in node] if isinstance(node, list) else node

    validator = Draft202012Validator(
        absolute(schema), registry=registry, format_checker=Draft202012Validator.FORMAT_CHECKER
    )
    validator.validate(body)
    return body


def check_error(response, status, code):
    """For answers no path describes (405, unknown path): the Error schema."""
    assert response.status_code == status, response.text
    body = fits(response.json(), {"$ref": "#/components/schemas/Error"})
    assert body["error"]["code"] == code


# Every address that reads data, and its path in the contract.
DATA_PATHS = {
    "/api/stories": "/api/stories",
    "/api/community": "/api/community",
    f"/api/stories/{uuid.uuid4()}": "/api/stories/{story_id}",
    "/api/tools": "/api/tools",
    "/api/incidents": "/api/incidents",
    "/api/notices": "/api/notices",
    "/api/sources": "/api/sources",
}


@pytest.fixture
def filled(conn, put, match, sources, feed_server, known_tools):
    """Stories of every kind, facts, support dates and failed sources."""
    feed_server.routes["/eol"] = eol(python=[release("3.14", ends="2030-10-01")])
    feed_server.routes["/cisa"] = as_json(
        {"vulnerabilities": [{"cveID": "CVE-2026-1111", "dateAdded": "2026-01-02"}]}
    )
    run_once(known_tools)
    put("a", "Flaw CVE-2026-1111 in Python", topic="security")
    put("b", "Undated news about NGINX", date=None, topic="ai")
    put("c", "Flaw CVE-2026-2222 found")
    match()
    facts.update(conn, config.sources())
    put("a", "Still waiting")


def test_every_answer_fits_the_contract(client, filled):
    stories = check(client.get("/api/stories"), "/api/stories")["stories"]
    assert [s["urgency"] for s in stories].count("exploited") == 1
    assert len(stories) == 3
    one = client.get(f"/api/stories/{stories[0]['id']}")
    assert check(one, "/api/stories/{story_id}") == stories[0]
    tools = check(client.get("/api/tools"), "/api/tools")["tools"]
    assert [t["name"] for t in tools] == sorted((t["name"] for t in tools), key=str.casefold)
    status = check(client.get("/api/sources"), "/api/sources")
    assert status["pending_items"] == 1
    order = [(s["kind"] != "news", s["name"].casefold()) for s in status["sources"]]
    assert order == sorted(order)
    check(client.get("/health"), "/health", 200)
    check(client.get("/api/stories?unknown=1"), "/api/stories", 200)


def test_answers_before_the_first_run(client):
    check(client.get("/api/stories"), "/api/stories", 200)
    check(client.get("/api/tools"), "/api/tools", 200)
    status = check(client.get("/api/sources"), "/api/sources", 200)
    assert status["out_of_date"] is True and status["last_update_at"] is None
    assert {s["state"] for s in status["sources"]} == {"waiting"}


def test_error_answers(client, filled, monkeypatch):
    missing = client.get(f"/api/stories/{uuid.uuid4()}")
    assert check(missing, "/api/stories/{story_id}", 404)["error"]["code"] == "not_found"
    for bad in ("1", "not-a-uuid", uuid.uuid4().hex):
        answer = client.get(f"/api/stories/{bad}")
        assert check(answer, "/api/stories/{story_id}", 422)["error"]["code"] == "invalid_request"
    check_error(client.get("/api/nothing"), 404, "not_found")
    for path in ("/docs", "/openapi.json", "/api/stories/"):
        assert client.get(path).status_code == 404

    def broken():
        raise RuntimeError("secret detail")

    monkeypatch.setattr(api.app, "connect", broken)
    for path, described in DATA_PATHS.items():
        answer = client.get(path)
        assert check(answer, described, 500)["error"]["code"] == "internal"
        assert "secret" not in answer.text


def test_an_old_story_is_gone(client, conn, filled):
    story = client.get("/api/stories").json()["stories"][0]
    conn.execute("UPDATE items SET published_at = now() - interval '15 days'")
    conn.execute("UPDATE items SET first_seen_at = now() - interval '15 days'")
    assert client.get("/api/stories").json() == {"stories": []}
    assert client.get(f"/api/stories/{story['id']}").status_code == 404


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
def test_only_reading(client, conn, filled, method):
    story = client.get("/api/stories").json()["stories"][0]["id"]
    snapshot = "SELECT (SELECT count(*) FROM items) a, (SELECT count(*) FROM sources) b"
    before = conn.execute(snapshot).fetchone()
    for path in (
        "/health", "/api/stories", f"/api/stories/{story}", "/api/community", "/api/tools",
            "/api/sources",
        "/", "/api/nothing",
    ):  # fmt: skip
        answer = client.request(method, path)
        assert answer.status_code in (404, 405), path
        expected = "method_not_allowed" if answer.status_code == 405 else "not_found"
        check_error(answer, answer.status_code, expected)
    assert conn.execute(snapshot).fetchone() == before


def reader_url(database):
    return make_conninfo(
        **conninfo_to_dict(database) | {"user": "radar_api", "password": "test-api"}
    )


@pytest.mark.parametrize(
    "statement",
    [
        "INSERT INTO kev VALUES ('CVE-2026-1', NULL)",
        "UPDATE sources SET state = 'ok'",
        "DELETE FROM items",
        "TRUNCATE items",
        "CREATE TABLE x (y int)",
    ],
)
def test_the_user_of_the_api_cannot_write(database, statement):
    with psycopg.connect(reader_url(database), autocommit=True) as reader:
        reader.execute("SELECT count(*) FROM items")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            reader.execute(statement)


def test_the_api_works_as_that_user(database, client, filled, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", reader_url(database))
    for path in ("/api/stories", "/api/tools", "/api/sources", "/health"):
        assert client.get(path).status_code == 200
    # NOTIFY writes nothing, so the read-only user may send it.
    headers = {"X-Stack-Radar": "refresh"}
    assert client.post("/api/refresh", headers=headers).status_code == 202


class Switch:
    """A TCP forwarder to the database that can be turned off and on."""

    def __init__(self, host, port):
        self.to = (host, port)
        self.open: list[socket.socket] = []
        self.on = True
        self.listener = socket.create_server(("127.0.0.1", 0))
        self.port = self.listener.getsockname()[1]
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self):
        while True:
            try:
                near, _ = self.listener.accept()
            except OSError:
                return
            if not self.on:
                near.close()
                continue
            far = socket.create_connection(self.to)
            self.open += [near, far]
            for a, b in ((near, far), (far, near)):
                threading.Thread(target=self._copy, args=(a, b), daemon=True).start()

    def _copy(self, source, target):
        try:
            while data := source.recv(65536):
                target.sendall(data)
            target.shutdown(socket.SHUT_WR)
        except OSError:
            pass

    def off(self):
        self.on = False
        for connection in self.open:
            connection.close()


def test_health_while_the_database_is_off(database, client, monkeypatch):
    url = urlsplit(database)
    switch = Switch(url.hostname, url.port or 5432)
    parts = conninfo_to_dict(database) | {"host": "127.0.0.1", "port": switch.port}
    monkeypatch.setenv("DATABASE_URL", make_conninfo(**parts))
    check(client.get("/health"), "/health", 200)
    switch.off()
    check(client.get("/health"), "/health", 503)
    for path, described in DATA_PATHS.items():
        assert check(client.get(path), described, 503)["error"]["code"] == "unavailable"
    switch.on = True
    check(client.get("/health"), "/health", 200)
    switch.listener.close()


def test_pending_items(client, conn, put, match, known_tools):
    conn.execute("UPDATE sources SET last_success_at = now(), state = 'ok' WHERE kind = 'news'")
    put("a", "First")
    put("b", "Poison")
    status = client.get("/api/sources").json()
    assert (status["pending_items"], status["out_of_date"]) == (2, False)
    assert status["oldest_pending_since"]
    conn.execute("UPDATE items SET pending_since = now() - interval '61 minutes'")
    status = client.get("/api/sources").json()
    assert status["out_of_date"] is True
    age = datetime.now(UTC) - datetime.fromisoformat(status["oldest_pending_since"])
    assert age.total_seconds() > 3600
    match()
    status = client.get("/api/sources").json()
    assert (status["pending_items"], status["oldest_pending_since"]) == (0, None)
    assert status["out_of_date"] is False


def test_one_item_that_always_fails(client, conn, put, match, caplog):
    conn.execute("UPDATE sources SET last_success_at = now(), state = 'ok' WHERE kind = 'news'")
    conn.execute(
        """CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS
           $$ BEGIN RAISE 'no'; END $$"""
    )
    conn.execute(
        """CREATE TRIGGER refuse BEFORE UPDATE OF story_id ON items FOR EACH ROW
           WHEN (NEW.headline = 'Poison') EXECUTE FUNCTION refuse()"""
    )
    put("a", "Poison", url="https://example.com/poison")
    for n in range(5):
        put("b", f"Item {n}")
    match()
    assert len(client.get("/api/stories").json()["stories"]) == 5
    assert client.get("/api/sources").json()["pending_items"] == 1
    assert "cannot match item from a: https://example.com/poison" in caplog.text
    conn.execute("UPDATE items SET pending_since = now() - interval '2 hours'")
    assert client.get("/api/sources").json()["out_of_date"] is True
    conn.execute("UPDATE items SET published_at = now() - interval '15 days'")
    status = client.get("/api/sources").json()
    assert (status["pending_items"], status["oldest_pending_since"]) == (0, None)
    assert status["out_of_date"] is False


def test_feeds_not_read_for_3_hours(client, conn):
    conn.execute("UPDATE sources SET last_success_at = now() - interval '181 minutes'")
    assert client.get("/api/sources").json()["out_of_date"] is True


def test_one_state_while_items_join(database, client, put, match, known_tools):
    groups = 60
    for n in range(groups):
        put("a", f"Flaw CVE-2026-{5000 + n} in a router")
    match()
    done = threading.Event()

    def join():
        with db.connect() as writer:
            while not done.is_set() and process_one(writer, known_tools):
                time.sleep(0.005)
        done.set()

    for n in range(groups):
        put("b", f"Another report on CVE-2026-{5000 + n}")
    thread = threading.Thread(target=join)
    thread.start()
    answers = 0
    while not done.is_set() or answers == 0:
        stories = client.get("/api/stories").json()["stories"]
        ids = [s["id"] for s in stories]
        assert len(ids) == len(set(ids)) == groups
        urls = [i["url"] for s in stories for i in s["items"]]
        assert len(urls) == len(set(urls))
        answers += 1
    thread.join()
    assert answers > 1
    assert sum(len(s["items"]) for s in client.get("/api/stories").json()["stories"]) == 2 * groups


def test_10000_stories(client, conn):
    conn.execute(
        """INSERT INTO items (source_id, feed_key, topic, headline, snippet, url, cves,
                              story_id, pending_since)
           SELECT 'a', n::text, 'security', 'Made-up item ' || n, repeat('text ', 39),
                  'https://example.com/' || n, ARRAY['CVE-2026-' || (10000 + n)],
                  gen_random_uuid(), NULL
           FROM generate_series(1, 10000) n"""
    )
    started = time.monotonic()
    response = client.get("/api/stories")
    took = time.monotonic() - started
    assert len(response.json()["stories"]) == 10_000
    assert took <= 5, f"{took:.1f} s"
