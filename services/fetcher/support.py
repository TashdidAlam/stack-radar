"""Support dates from endoflife.date, read once a day (rule 24)."""

import json
import logging

import psycopg
from psycopg.types.json import Jsonb

from common import db
from common.download import Failure, download
from common.tools import Tool

log = logging.getLogger("fetcher")


def _versions(body: bytes) -> list[dict]:
    try:
        releases = json.loads(body)
        releases.sort(key=lambda r: str(r.get("releaseDate") or ""), reverse=True)
        versions = [{"version": str(r["cycle"])[:50], "eol": r.get("eol")} for r in releases]
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError) as error:
        raise Failure("unreadable", str(error)) from error
    if not versions:
        raise Failure("empty")
    return versions


def update(tools: list[Tool], template: str) -> None:
    with db.connect() as conn:
        fresh = {
            row["tool_id"]
            for row in conn.execute(
                "SELECT tool_id FROM releases WHERE checked_at > now() - interval '23 hours'"
            )
        }
        due = [tool for tool in tools if tool.eol and tool.id not in fresh]
        if not due:
            return
        failure = None
        for tool in due:
            try:
                versions = _versions(download(template.format(product=tool.eol)).body)
            except Failure as error:
                failure = error.reason
                log.warning("endoflife.date, %s: %s", tool.eol, error)
                continue
            try:
                conn.execute(
                    """INSERT INTO releases VALUES (%s, %s, now()) ON CONFLICT (tool_id)
                       DO UPDATE SET versions = excluded.versions, checked_at = now()""",
                    [tool.id, Jsonb(versions)],
                )
            except psycopg.Error as error:
                if conn.broken:
                    raise  # the database is off: the run fails
                failure = "unreadable"
                log.warning("endoflife.date, %s: %s", tool.eol, error)
        db.record(conn, "endoflife", failure)
