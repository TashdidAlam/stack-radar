"""Made-up news feeds and facts for the browser tests on the running portal.

OFF=cisa, OFF=epss or OFF=nvd switches that fact source off from the start.
"""

import json
import os
import threading
from datetime import UTC, datetime, timedelta
from email.utils import format_datetime
from urllib.parse import parse_qs, urlsplit

import yaml
from feedserver import FeedServer, rss

NOW = datetime.now(UTC).replace(microsecond=0)
TODAY = NOW.date()
OFF = os.environ.get("OFF", "")


def item(headline: str, hours_ago: float) -> dict:
    slug = str(abs(hash(headline)))
    return {
        "title": headline,
        "link": f"https://news.example/{slug}",
        "guid": slug,
        "pubDate": format_datetime(NOW - timedelta(hours=hours_ago)),
    }


FEEDS = {
    "harbour": [
        item("NGINX flaw lets strangers read files, CVE-2026-90001", 5),
        item("Kubernetes API server hole allows escape, CVE-2026-90002", 8),
        item("PostgreSQL leaks a little memory, CVE-2026-90003", 2),
    ],
    "ledger": [
        item("Patch now: CVE-2026-90002 opens clusters to anyone", 6),
        item("Redis servers broken into and passwords taken", 3),
        item("Jenkins plugin flaw used in attacks, CVE-2026-90004", 7),
    ],
    "almanac": [
        item("Kubernetes gets a quieter scheduler", 1),
        item("Averylongword" * 40, 9),
        item("Исследователи нашли новую уязвимость в популярном сервере очередей", 10),
        item("研究人员发现云存储服务存在严重漏洞并敦促用户立即更新系统版本", 11),
    ],
    "models": [item("OpenAI shows a new drawing model", 4)],
}
CVSS = {"CVE-2026-90001": 9.8, "CVE-2026-90002": 8.8, "CVE-2026-90003": 4.3, "CVE-2026-90004": 9.1}
EPSS = {"CVE-2026-90001": 0.9, "CVE-2026-90002": 0.2, "CVE-2026-90003": 0.01,
        "CVE-2026-90004": 0.5}  # fmt: skip
LISTED = ["CVE-2026-90001", "CVE-2026-90004"]


def answer(handler, value) -> None:
    handler.reply(200, {"Content-Type": "application/json"}, json.dumps(value).encode())


def facts(name: str, value):
    """A fact source. `value` gets the query of the request."""

    def route(handler):
        if OFF == name:
            handler.reply(503)
        else:
            answer(handler, value(parse_qs(urlsplit(handler.path).query)))

    return route


def nvd(query):
    cve = query["cveId"][0]
    score = {"source": "nvd@nist.gov", "cvssData": {"version": "3.1", "baseScore": CVSS[cve]}}
    record = {"id": cve, "vulnStatus": "Analyzed", "metrics": {"cvssMetricV31": [score]}}
    return {"vulnerabilities": [{"cve": record}]}


def releases(product: str) -> list[dict]:
    """(version, last day of support in days from today, or False for no end date)."""
    versions = {
        "kubernetes": [("1.35", 700), ("1.32", 23)],
        "postgresql": [("17", 900), ("13", -1)],
    }
    return [
        {
            "cycle": version,
            "releaseDate": f"2024-01-{20 - n:02d}",
            "eol": False if days is False else (TODAY + timedelta(days=days)).isoformat(),
        }
        for n, (version, days) in enumerate(versions.get(product, [("1", False)]))
    ]


def main() -> None:
    server = FeedServer(("0.0.0.0", 8000))
    for name, items in FEEDS.items():
        server.routes[f"/feed/{name}"] = (200, {"Content-Type": "application/rss+xml"}, rss(*items))
    listed = [{"cveID": cve, "dateAdded": TODAY.isoformat()} for cve in LISTED]
    server.routes["/cisa"] = facts("cisa", lambda query: {"vulnerabilities": listed})
    server.routes["/epss"] = facts(
        "epss",
        lambda query: {
            "data": [{"cve": c, "epss": str(EPSS[c])} for c in query["cve"][0].split(",")]
        },
    )
    server.routes["/nvd"] = facts("nvd", nvd)
    with open("/app/tools.yaml", encoding="utf-8") as file:
        for product in (tool["eol"] for tool in yaml.safe_load(file) if "eol" in tool):
            body = json.dumps(releases(product)).encode()
            server.routes[f"/eol/{product}.json"] = (200, {}, body)
    # Last, so that the health check passes only when every route is there.
    server.routes["/ready"] = (200,)
    threading.Event().wait()


if __name__ == "__main__":
    main()
