"""The API of docs/api.yaml. It only reads; a refresh is a signal to the fetcher."""

import logging
import uuid
from datetime import UTC, datetime, timedelta

import psycopg
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from common import db, links, noise, tools, urgency

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("api")

# A mistake in tools.yaml stops the start here.
TOOLS = sorted(tools.load(), key=lambda tool: tool.name.casefold())

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)

MESSAGES = {
    "invalid_request": "The story ID is not valid.",
    "not_found": "This story does not exist.",
    "method_not_allowed": "This method is not allowed here.",
    "forbidden": "Only the portal itself may ask for this.",
    "internal": "Something went wrong.",
    "unavailable": "The data is not available right now.",
}


def error(status: int, code: str, message: str | None = None, headers=None) -> JSONResponse:
    body = {"error": {"code": code, "message": message or MESSAGES[code]}}
    return JSONResponse(body, status_code=status, headers=headers)


@app.exception_handler(HTTPException)
def http_error(request: Request, exc: HTTPException):
    if exc.status_code == 405:
        return error(405, "method_not_allowed", headers=exc.headers)
    return error(404, "not_found", "This address does not exist.")


@app.exception_handler(psycopg.OperationalError)
@app.exception_handler(psycopg.errors.UndefinedTable)  # nobody has created the tables yet
@app.exception_handler(psycopg.errors.UndefinedColumn)  # or an update is not through yet
def database_off(request: Request, exc: Exception):
    log.warning("database: %s", exc)
    return error(503, "unavailable")


@app.exception_handler(Exception)
def internal(request: Request, exc: Exception):
    return error(500, "internal")


def connect() -> psycopg.Connection:
    conn = db.connect(connect_timeout=3)
    conn.execute("SET statement_timeout = '10s'")
    return conn


def stamp(value: datetime | None) -> str | None:
    return value and value.astimezone(UTC).isoformat().replace("+00:00", "Z")


@app.get("/health")
def health():
    with connect() as conn:
        conn.execute("SELECT 1")
    return {"status": "ok"}


# --- stories ---------------------------------------------------------------

ITEMS = """SELECT story_id, source_id, topic, headline, url, snippet, published_at,
                  first_seen_at, item_time, tools, cves, shown_cves, words, numbers
           FROM items WHERE story_id IN ({})
           ORDER BY item_time, id"""
RECENT = """SELECT story_id FROM items
            WHERE story_id IS NOT NULL AND item_time >= now() - interval '14 days'"""
ONE = """SELECT story_id FROM items
         WHERE story_id = %s AND item_time >= now() - interval '14 days'"""


def cve_objects(conn, cves: list[str]) -> dict[str, dict]:
    listed = conn.execute("SELECT cve, added FROM kev WHERE cve = ANY(%s)", [cves]).fetchall()
    listed = {row["cve"]: row["added"] for row in listed}
    # "No" needs a list that was read in the last 48 hours (rule 20).
    fresh = conn.execute(
        """SELECT 1 FROM sources
           WHERE id = 'cisa' AND last_success_at > now() - interval '48 hours'"""
    ).fetchone()
    facts = {
        row["cve"]: row
        for row in conn.execute(
            "SELECT cve, score, epss FROM cve_facts WHERE cve = ANY(%s)", [cves]
        )
    }
    result = {}
    for cve in cves:
        score = facts.get(cve, {}).get("score")
        probability = facts.get(cve, {}).get("epss")
        exploited = "yes" if cve in listed else "no" if fresh else "unknown"
        since = listed.get(cve)
        result[cve] = {
            "id": cve,
            "url": f"https://nvd.nist.gov/vuln/detail/{cve}",
            "urgency": urgency.of_cve(exploited, score, probability),
            "exploited": exploited,
            "exploited_since": since.isoformat() if since else None,
            "severity": urgency.severity(score),
            "cvss_score": score,
            "attack_probability": probability,
        }
    return result


POSTS = """SELECT source_id, post_id, headline, url, talk_url, points, comments, posted_at
           FROM discussions WHERE posted_at >= now() - interval '14 days'
           ORDER BY points DESC NULLS LAST, source_id, post_id"""


def discussion(post: dict, names: dict) -> dict:
    return {
        "source_id": post["source_id"],
        "source_name": names.get(post["source_id"], post["source_id"]),
        "url": post["talk_url"],
        "points": post["points"],
        "comments": post["comments"],
    }


def stories(query: str, parameters: list) -> list[dict]:
    with connect() as conn:
        # One state of the data for all the questions below.
        conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
        with conn.transaction():
            rows = conn.execute(ITEMS.format(query), parameters).fetchall()
            facts = cve_objects(conn, sorted({cve for row in rows for cve in row["cves"]}))
            names = {row["id"]: row["name"] for row in conn.execute("SELECT id, name FROM sources")}
            posts = conn.execute(POSTS).fetchall()
    # A post only hangs under a story. It changes none of its values (rules against noise, 4).
    talks: dict = {}
    linked = links.link(posts, rows)
    for post in posts:
        if story_id := linked.get((post["source_id"], post["post_id"])):
            talks.setdefault(story_id, []).append(discussion(post, names))
    grouped: dict = {}
    for row in rows:
        grouped.setdefault(row["story_id"], []).append(row)
    result = []
    for story_id, items in grouped.items():
        cves = sorted(
            (facts[c] for c in {c for item in items for c in item["cves"]}),
            key=lambda c: (
                urgency.ORDER.index(c["urgency"]),
                -(c["cvss_score"] or 0),
                c["id"],
            ),
        )
        topics = {item["topic"] for item in items} | ({"security"} if cves else set())
        topics = sorted(topics, key=["security", "ai", "cloud"].index)
        latest = max(item["item_time"] for item in items)
        story = {
            "id": str(story_id),
            "topics": topics,
            "latest_at": stamp(latest),
            "urgency": urgency.of_story([c["urgency"] for c in cves], topics),
            "tools": sorted({tool for item in items for tool in item["tools"]}),
            "cves": cves,
            "discussions": talks.get(story_id, []),
            "items": [
                {
                    "source_id": item["source_id"],
                    "source_name": names.get(item["source_id"], item["source_id"]),
                    "headline": item["headline"],
                    "url": item["url"],
                    "snippet": item["snippet"],
                    "published_at": stamp(item["published_at"]),
                    "first_seen_at": stamp(item["first_seen_at"]),
                    "advert": noise.is_advert(
                        item["headline"], item["url"], item["snippet"], bool(item["shown_cves"])
                    ),
                }
                for item in items
            ],
        }
        result.append((latest, story))
    result.sort(key=lambda pair: pair[1]["id"])
    result.sort(key=lambda pair: pair[0], reverse=True)
    return [story for _, story in result]


@app.get("/api/stories")
def list_stories():
    return JSONResponse({"stories": stories(RECENT, [])})


@app.get("/api/stories/{story_id}")
def get_story(story_id: str):
    try:
        valid = str(uuid.UUID(story_id)) == story_id.lower()
    except ValueError:
        valid = False
    if not valid:
        return error(422, "invalid_request")
    found = stories(ONE, [story_id])
    return JSONResponse(found[0]) if found else error(404, "not_found")


# --- community -------------------------------------------------------------


@app.get("/api/community")
def list_community():
    with connect() as conn:
        conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
        with conn.transaction():
            posts = conn.execute(POSTS).fetchall()
            rows = conn.execute(
                """SELECT story_id, url, words, numbers, item_time FROM items
                   WHERE story_id IS NOT NULL AND item_time >= now() - interval '14 days'
                   ORDER BY item_time, id"""
            ).fetchall()
            names = {row["id"]: row["name"] for row in conn.execute("SELECT id, name FROM sources")}
    linked = links.link(posts, rows)
    # One article is one row, however many sites discuss it.
    grouped: dict = {}
    for post in posts:
        key = links.address(post["url"]) if post["url"] else post["talk_url"]
        grouped.setdefault(key, []).append(post)
    result = []
    for group in grouped.values():
        first = group[0]  # the one with the most points
        story = next((s for p in group if (s := linked.get((p["source_id"], p["post_id"])))), None)
        named = {t for p in group for t in tools.find(TOOLS, p["headline"], "", False)}
        result.append(
            {
                "id": f"{first['source_id']}:{first['post_id']}",
                "headline": first["headline"],
                "url": first["url"] or first["talk_url"],
                "story_id": str(story) if story else None,
                "posted_at": stamp(min(p["posted_at"] for p in group)),
                "points": first["points"],
                "popular": any(
                    p["points"] is None or p["points"] >= noise.POPULAR.get(p["source_id"], 100)
                    for p in group
                ),
                "tools": sorted(named),
                "discussions": [discussion(p, names) for p in group],
            }
        )
    result.sort(key=lambda post: post["id"])
    result.sort(key=lambda post: post["posted_at"], reverse=True)
    return {"posts": result}


# --- refresh ---------------------------------------------------------------


@app.post("/api/refresh")
def refresh(request: Request):
    """Wake the fetcher. It still reads each feed at most every 30 minutes (rule 26)."""
    # A page of another website can't set this header: the browser would ask first,
    # and the answer to that question never allows it.
    if request.headers.get("x-stack-radar") != "refresh":
        return error(403, "forbidden")
    with connect() as conn:
        row = conn.execute(
            """SELECT now() AS at, count(*) FILTER (WHERE not_before <= now()) AS due
               FROM sources WHERE active AND kind IN ('news', 'community')"""
        ).fetchone()
        # A signal writes nothing, so the read-only user can send it.
        conn.execute("NOTIFY refresh")
    return JSONResponse({"at": stamp(row["at"]), "due": row["due"]}, status_code=202)


# --- tools and sources -----------------------------------------------------


@app.get("/api/tools")
def list_tools():
    with connect() as conn:
        releases = {row["tool_id"]: row for row in conn.execute("SELECT * FROM releases")}
    today = datetime.now(UTC).date()
    result = []
    for tool in TOOLS:
        release = releases.get(tool.id) if tool.eol else None
        versions = release["versions"] if release else []
        result.append(
            {
                "id": tool.id,
                "name": tool.name,
                "group": tool.group,
                "logo": tool.logo,
                "has_versions": tool.eol is not None,
                "versions": [urgency.support(v["version"], v["eol"], today) for v in versions],
                "support_checked_at": stamp(release["checked_at"]) if release else None,
            }
        )
    return {"tools": result}


@app.get("/api/sources")
def list_sources():
    with connect() as conn:
        conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
        with conn.transaction():
            sources = conn.execute(
                """SELECT id, name, kind, topic, state, failure, last_success_at, last_attempt_at
                   FROM sources WHERE active"""
            ).fetchall()
            pending = conn.execute(
                """SELECT count(*) AS number, min(pending_since) AS oldest FROM items
                   WHERE pending_since IS NOT NULL AND item_time >= now() - interval '14 days'"""
            ).fetchone()
            now = conn.execute("SELECT now() AS now").fetchone()["now"]
    kinds = ["news", "community", "facts"]
    sources.sort(key=lambda s: (kinds.index(s["kind"]), s["name"].casefold()))
    read = [s["last_success_at"] for s in sources if s["kind"] == "news" and s["last_success_at"]]
    last = max(read, default=None)
    oldest = pending["oldest"]
    out_of_date = (
        last is None
        or now - last > timedelta(hours=3)
        or (oldest is not None and now - oldest > timedelta(hours=1))
    )
    for source in sources:
        source["last_success_at"] = stamp(source["last_success_at"])
        source["last_attempt_at"] = stamp(source["last_attempt_at"])
    return {
        "last_update_at": stamp(last),
        "pending_items": pending["number"],
        "oldest_pending_since": stamp(oldest),
        "out_of_date": out_of_date,
        "sources": sources,
    }
