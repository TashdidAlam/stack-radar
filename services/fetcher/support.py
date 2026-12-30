"""Support dates and newest versions from endoflife.date, read once a day (rule 24)."""

import json
import logging
from datetime import date, timedelta

import psycopg
from psycopg.types.json import Jsonb

from common import db
from common.download import Failure, download
from common.tools import Tool
from fetcher.feeds import clean_url, plain

log = logging.getLogger("fetcher")
GAP = timedelta(minutes=30)  # the whole list is about 3 MB: not more often than this


def _date(value) -> str | None:
    """A day such as "2027-01-31", or None."""
    try:
        return date.fromisoformat(value).isoformat() if len(value) == 10 else None
    except (ValueError, TypeError):
        return None


def _version(release: dict) -> dict:
    latest = release.get("latest")
    latest = latest if isinstance(latest, dict) else {}
    link = latest.get("link")
    name = latest.get("name")
    return {
        "version": str(release["name"])[:50],
        # The end date, else True if support has ended, else False: no end date yet.
        "eol": _date(release.get("eolFrom")) or release.get("isEol") is True,
        "released": _date(release.get("releaseDate")),
        "latest": plain(name, 50) or None if isinstance(name, str) else None,
        "latest_date": _date(latest.get("date")),
        "latest_url": clean_url(link) if isinstance(link, str) else None,
    }


def _versions(releases) -> list[dict]:
    """Newest first. Raises Failure."""
    try:
        versions = [_version(r) for r in releases]
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError) as error:
        raise Failure("unreadable", str(error)) from error
    if not versions:
        raise Failure("empty")
    versions.sort(key=lambda v: v["released"] or "", reverse=True)
    return versions


def _products(body: bytes) -> dict:
    try:
        products = json.loads(body)["result"]
        return {p["name"]: p["releases"] for p in products if isinstance(p["name"], str)}
    except (ValueError, TypeError, KeyError, RecursionError) as error:
        raise Failure("unreadable", str(error)) from error


def update(tools: list[Tool], url: str) -> None:
    with db.connect() as conn:
        # A row of an older version of the portal has no newest version: it is read again.
        fresh = {
            row["tool_id"]
            for row in conn.execute(
                """SELECT tool_id FROM releases
                   WHERE checked_at > now() - interval '23 hours' AND versions->0 ? 'latest'"""
            )
        }
        due = [tool for tool in tools if tool.eol and tool.id not in fresh]
        if not due:
            return
        claim = conn.execute(
            """UPDATE sources SET not_before = now() + %s
               WHERE id = 'endoflife' AND not_before <= now() RETURNING id""",
            [GAP],
        ).fetchone()
        if claim is None:
            return
        try:
            products = _products(download(url).body)
        except Failure as error:
            log.warning("endoflife.date: %s", error)
            db.record(conn, "endoflife", error.reason)
            return
        failure = None
        for tool in due:
            try:
                versions = _versions(products.get(tool.eol, []))
                conn.execute(
                    """INSERT INTO releases VALUES (%s, %s, now()) ON CONFLICT (tool_id)
                       DO UPDATE SET versions = excluded.versions, checked_at = now()""",
                    [tool.id, Jsonb(versions)],
                )
            except Failure as error:
                failure = error.reason
                log.warning("endoflife.date, %s: %s", tool.eol, error)
            except psycopg.Error as error:
                if conn.broken:
                    raise  # the database is off: the run fails
                failure = "unreadable"
                log.warning("endoflife.date, %s: %s", tool.eol, error)
        db.record(conn, "endoflife", failure)
