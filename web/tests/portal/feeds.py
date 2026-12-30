"""Made-up news feeds, facts and a status page for the browser tests on the running portal.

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


# The fixed versions of the CVE records. None: the record names only the last version
# with the hole, so GitHub's advisory is asked.
FIXED = {
    "CVE-2026-90001": ("NGINX", "1.29.5"),
    "CVE-2026-90002": ("Kubernetes", "1.35.2"),
    "CVE-2026-90003": ("PostgreSQL", None),
    "CVE-2026-90004": ("Jenkins", "2.541"),
}


def cve_record(query):
    cve = query["id"][0]
    product, fixed = FIXED[cve]
    version = {"version": "0", "status": "affected"}
    version |= {"lessThan": fixed} if fixed else {"lessThanOrEqual": "17.2"}
    return {
        "cveMetadata": {"cveId": cve, "state": "PUBLISHED"},
        "containers": {"cna": {"affected": [{"product": product, "versions": [version]}]}},
    }


def advisories(query):
    fixed = [{"package": {"name": "postgresql"}, "first_patched_version": "17.3"}]
    url = "https://github.com/advisories/GHSA-test-test-test"
    return [{"cve_id": query["cve_id"][0], "html_url": url, "vulnerabilities": fixed}]


def releases(product: str) -> list[dict]:
    """One product of the v1 list of endoflife.date. A version is (name, last day of support
    in days from today or None for no end date, newest patch or None)."""
    versions = {
        "kubernetes": [("1.35", 700, None), ("1.32", 23, "1.32.9")],
        "postgresql": [("17", 900, None), ("13", -1, None)],
    }
    return [
        {
            "name": version,
            "releaseDate": f"2024-01-{20 - n:02d}",
            "isEol": days is not None and days < 0,
            "eolFrom": None if days is None else (TODAY + timedelta(days=days)).isoformat(),
            "latest": None if patch is None else {"name": patch, "date": TODAY.isoformat()},
        }
        for n, (version, days, patch) in enumerate(versions.get(product, [("1", None, None)]))
    ]


def status_page() -> bytes:
    """A history feed in the form of githubstatus.com, with one open problem."""
    updated = (NOW - timedelta(hours=1)).isoformat()
    return (
        '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">'
        "<entry><id>tag:example,2005:Incident/1</id><title>Actions runs are delayed</title>"
        '<link rel="alternate" href="https://status.example/incidents/1"/>'
        f"<published>{updated}</published><updated>{updated}</updated>"
        '<content type="html">&lt;p&gt;&lt;strong&gt;Investigating&lt;/strong&gt; - '
        "Runs start late.&lt;/p&gt;</content></entry></feed>"
    ).encode()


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
    server.routes["/cve"] = facts("cve", cve_record)
    server.routes["/ghsa"] = facts("ghsa", advisories)
    with open("/app/tools.yaml", encoding="utf-8") as file:
        products = [tool["eol"] for tool in yaml.safe_load(file) if "eol" in tool]
    everything = {"result": [{"name": p, "releases": releases(p)} for p in products]}
    server.routes["/eol"] = (200, {}, json.dumps(everything).encode())
    server.routes["/status"] = (200, {"Content-Type": "application/atom+xml"}, status_page())
    # Last, so that the health check passes only when every route is there.
    server.routes["/ready"] = (200,)
    threading.Event().wait()


if __name__ == "__main__":
    main()
