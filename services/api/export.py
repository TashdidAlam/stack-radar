"""python -m api.export writes the answers of the API as one JSON file, for the public link.

No text from the articles: the snippets and the notes of the status pages are left empty. It
ends with an error, and so nothing is published, if the answers hold anything of a website that
is not in config.PUBLIC.
"""

import json
import sys
from datetime import UTC, datetime

from api import app
from common import config
from common.providers import PROVIDERS


def _left_out() -> dict:
    """The websites of the portal that the public page doesn't read."""
    every = config.all_sources()
    gone = {kind: [s for s in every.get(kind, []) if s["id"] not in config.PUBLIC]
            for kind in config.LISTS}  # fmt: skip
    return {
        "news": sorted((s["name"] for s in gone["news"]), key=str.casefold),
        "notices": [s["name"] for s in gone["news"] if s.get("notices")],
        "status": [
            {
                "id": s["id"],
                "name": s["name"],
                "page": PROVIDERS.get(s["id"], {}).get("page"),
                "tools": app.provider_tools(s["id"]),
            }
            for s in gone["status"]
        ],
    }


def export() -> dict:
    stories = app.stories(app.RECENT, [])
    for story in stories:
        for item in story["items"]:
            item["snippet"] = ""
    posts = app.list_community()["posts"]
    providers = app.list_incidents()["providers"]
    for provider in providers:
        for incident in provider["incidents"]:
            incident["note"] = ""
    notices = app.list_notices()["notices"]
    used = {item["source_id"] for story in stories for item in story["items"]}
    used |= {d["source_id"] for entry in [*stories, *posts] for d in entry["discussions"]}
    used |= {entry["id"] for entry in providers} | {notice["source_id"] for notice in notices}
    if extra := used - config.PUBLIC:
        raise SystemExit(f"not for the public page: {', '.join(sorted(extra))}")
    return {
        "exported_at": app.stamp(datetime.now(UTC)),
        "status": app.list_sources(),
        "stories": stories,
        "tools": app.list_tools()["tools"],
        "posts": posts,
        "providers": providers,
        "notices": notices,
        "left_out": _left_out(),
    }


if __name__ == "__main__":
    json.dump(export(), sys.stdout, separators=(",", ":"))
