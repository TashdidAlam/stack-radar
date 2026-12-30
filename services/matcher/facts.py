"""The urgency data and the fixed versions: the CISA list, EPSS, NVD, the CVE records and
GitHub's advisories.

Every step first takes its turn in the database, so several copies of matcher
don't ask twice, and no transaction stays open while a source is asked. A turn
is taken for CLAIM only; the long wait is set together with the answer, so a
matcher that dies in between delays nothing.
"""

import json
import logging
import math
from datetime import date, timedelta

import psycopg
from psycopg.types.json import Jsonb

from common import db
from common.download import Failure, download
from matcher import records

CLAIM = timedelta(seconds=45)  # a download takes 30 at most
CISA_EVERY = timedelta(hours=6)
CISA_RETRY = timedelta(minutes=5)
EPSS_EVERY = timedelta(days=1)
EPSS_BATCH = 100
NVD_EVERY = timedelta(days=7)
NVD_UNKNOWN_EVERY = timedelta(hours=6)
NVD_INTERVAL = timedelta(seconds=6.5)  # without a key: 5 requests in 30 seconds
NVD_REFUSED_PAUSE = timedelta(seconds=60)
RETRY = timedelta(minutes=10)  # a source did not answer
RECORD_EVERY = timedelta(days=7)
RECORD_AGAIN = timedelta(hours=12)  # while no fixed version is named
RECORD_MISSING = timedelta(hours=6)  # the record is not published yet
RECORD_INTERVAL = timedelta(seconds=1)
ADVISORY_EVERY = timedelta(days=1)
# GitHub allows 60 requests an hour without a login, and the releases need some of them.
ADVISORY_INTERVAL = timedelta(seconds=90)
ADVISORY_REFUSED_PAUSE = timedelta(minutes=30)

log = logging.getLogger("facts")

# Only holes that a story of the last 14 days can show are asked about.
SHOWN = """SELECT unnest(cves) FROM items
           WHERE item_time >= now() - interval '14 days' AND story_id IS NOT NULL"""


def _json(url: str):
    body = download(url).body
    try:
        return json.loads(body)
    except (ValueError, RecursionError) as error:
        raise Failure("unreadable", str(error)) from error


def _take_turn(conn: psycopg.Connection, source: str, pause: timedelta) -> bool:
    return (
        conn.execute(
            """UPDATE sources SET not_before = now() + %s
               WHERE id = %s AND not_before <= now() RETURNING id""",
            [pause, source],
        ).fetchone()
        is not None
    )


def _wait(conn: psycopg.Connection, source: str, pause: timedelta) -> None:
    conn.execute("UPDATE sources SET not_before = now() + %s WHERE id = %s", [pause, source])


def _day(text) -> date | None:
    try:
        return date.fromisoformat(text)
    except (ValueError, TypeError):
        return None


def update_cisa(conn: psycopg.Connection, url: str) -> None:
    if not _take_turn(conn, "cisa", CLAIM):
        return
    try:
        data = _json(url)
        try:
            listed = {
                str(v["cveID"]).upper(): _day(v.get("dateAdded")) for v in data["vulnerabilities"]
            }
        except (KeyError, TypeError, AttributeError) as error:
            raise Failure("unreadable", str(error)) from error
        if not listed:
            raise Failure("empty")
    except Failure as failure:
        log.warning("CISA failed: %s", failure)
        with conn.transaction():
            db.record(conn, "cisa", failure.reason)
            _wait(conn, "cisa", CISA_RETRY)
        return
    try:
        with conn.transaction():
            conn.execute("DELETE FROM kev")
            with conn.cursor() as cursor:
                cursor.executemany("INSERT INTO kev VALUES (%s, %s)", list(listed.items()))
            db.record(conn, "cisa", None)
            _wait(conn, "cisa", CISA_EVERY)
    except Exception:
        if conn.broken:
            raise  # the database is off
        log.exception("CISA: the list cannot be stored")
        with conn.transaction():
            db.record(conn, "cisa", "unreadable")
            _wait(conn, "cisa", CISA_RETRY)
        return
    log.info("CISA: %d entries", len(listed))


def _number(value, highest: float) -> float | None:
    try:
        number = float(value)
    except (ValueError, TypeError):
        return None
    return number if math.isfinite(number) and 0 <= number <= highest else None


def update_epss(conn: psycopg.Connection, template: str) -> None:
    due = conn.execute(
        f"""UPDATE cve_facts SET epss_next = now() + %s WHERE cve IN (
                SELECT cve FROM cve_facts WHERE epss_next <= now() AND cve IN ({SHOWN})
                ORDER BY epss_next, cve DESC LIMIT %s FOR UPDATE SKIP LOCKED)
            RETURNING cve""",
        [CLAIM, EPSS_BATCH],
    ).fetchall()
    if not due:
        return
    cves = sorted(row["cve"] for row in due)
    try:
        data = _json(template.format(cve=",".join(cves)))
        try:
            found = {row["cve"]: _number(row["epss"], 1.0) for row in data["data"]}
        except (KeyError, TypeError) as error:
            raise Failure("unreadable", str(error)) from error
    except Failure as failure:
        log.warning("EPSS failed: %s", failure)
        with conn.transaction():
            db.record(conn, "epss", failure.reason)
            # The last known values stay.
            conn.execute(
                "UPDATE cve_facts SET epss_next = now() + %s WHERE cve = ANY(%s)", [RETRY, cves]
            )
        return
    with conn.transaction():
        for cve in cves:
            conn.execute(
                "UPDATE cve_facts SET epss = %s, epss_next = now() + %s WHERE cve = %s",
                [found.get(cve), EPSS_EVERY, cve],
            )
        db.record(conn, "epss", None)
    log.info("EPSS: asked %d, got %d", len(cves), len(found))


def nvd_score(data: dict, cve: str) -> float | None:
    """Rule 18: NVD's own scores first, then the newest CVSS version."""
    records = [v["cve"] for v in data["vulnerabilities"] if v["cve"]["id"] == cve]
    if not records or records[0].get("vulnStatus") == "Rejected":
        return None
    scores = []  # (own, version, score)
    for kind, entries in records[0].get("metrics", {}).items():
        if not kind.startswith("cvssMetric"):
            continue
        for entry in entries:
            values = entry.get("cvssData", {})
            score = _number(values.get("baseScore"), 10.0)
            if score is not None:
                version = _number(values.get("version"), 100.0) or 0.0
                scores.append((entry.get("source") == "nvd@nist.gov", version, score))
    return max(scores)[2] if scores else None


def _pick(table: str, due: str, where: str = "true") -> str:
    """The next hole to ask about. One notice can name thousands and a source answers one at a
    time, so those never asked come first, and among them those of items that name few."""
    return f"""SELECT f.cve FROM {table} f JOIN (
                   SELECT c AS cve, min(cardinality(cves)) AS size FROM items, unnest(cves) AS c
                   WHERE item_time >= now() - interval '14 days' AND story_id IS NOT NULL
                   GROUP BY c) s USING (cve)
               WHERE f.{due} <= now() AND {where}
               ORDER BY f.{due} > 'epoch', s.size, f.{due}, f.cve DESC
               LIMIT 1 FOR UPDATE OF f SKIP LOCKED"""


def update_nvd(conn: psycopg.Connection, template: str) -> None:
    pick = _pick("cve_facts", "nvd_next")
    if not conn.execute(pick).fetchone() or not _take_turn(conn, "nvd", NVD_INTERVAL):
        return
    row = conn.execute(
        f"UPDATE cve_facts SET nvd_next = now() + %s WHERE cve = ({pick}) RETURNING cve, score",
        [CLAIM],
    ).fetchone()
    if not row:
        return
    cve = row["cve"]
    try:
        data = _json(template.format(cve=cve))
        try:
            score = nvd_score(data, cve)
        except (KeyError, TypeError, AttributeError) as error:
            raise Failure("unreadable", str(error)) from error
    except Failure as failure:
        log.warning("NVD failed for %s: %s", cve, failure)
        # NVD answers 403 or 429 when it gets too many requests.
        with conn.transaction():
            db.record(conn, "nvd", failure.reason)
            if failure.status in (403, 429):
                _wait(conn, "nvd", NVD_REFUSED_PAUSE)
            conn.execute("UPDATE cve_facts SET nvd_next = now() + %s WHERE cve = %s", [RETRY, cve])
        return
    with conn.transaction():
        conn.execute(
            "UPDATE cve_facts SET score = %s, nvd_next = now() + %s WHERE cve = %s",
            [score, NVD_UNKNOWN_EVERY if score is None else NVD_EVERY, cve],
        )
        db.record(conn, "nvd", None)


def _claim(
    conn: psycopg.Connection, source: str, pause: timedelta, due: str, where: str = "true"
) -> str | None:
    """Takes the turn of a source and the next hole of the table fixes, or None."""
    pick = _pick("fixes", due, where)
    if not conn.execute(pick).fetchone() or not _take_turn(conn, source, pause):
        return None
    row = conn.execute(
        f"UPDATE fixes SET {due} = now() + %s WHERE cve = ({pick}) RETURNING cve", [CLAIM]
    ).fetchone()
    return row and row["cve"]


def _failed(conn, source: str, cve: str, failure: Failure, due: str, pause: timedelta) -> None:
    log.warning("%s failed for %s: %s", source, cve, failure)
    with conn.transaction():
        db.record(conn, source, failure.reason)
        if failure.status in (403, 429):
            _wait(conn, source, pause)
        conn.execute(f"UPDATE fixes SET {due} = now() + %s WHERE cve = %s", [RETRY, cve])


def update_record(conn: psycopg.Connection, template: str) -> None:
    """The CVE record: the score, and the fixed versions. What was read before stays."""
    cve = _claim(conn, "cve", RECORD_INTERVAL, "record_next")
    if not cve:
        return
    try:
        score, answer, rejected = records.parse_record(_json(template.format(cve=cve)), cve)
    except Failure as failure:
        if failure.status != 404:
            _failed(conn, "cve", cve, failure, "record_next", NVD_REFUSED_PAUSE)
            return
        # Reserved, not published yet. The source is fine.
        with conn.transaction():
            conn.execute(
                "UPDATE fixes SET record_next = now() + %s WHERE cve = %s", [RECORD_MISSING, cve]
            )
            db.record(conn, "cve", None)
        return
    named = records.has_fix(answer)
    with conn.transaction():
        conn.execute(
            """UPDATE fixes SET score = %s, record = %s, rejected = %s, record_read_at = now(),
                   fixed = %s OR advisory_url IS NOT NULL, record_next = now() + %s
               WHERE cve = %s""",
            [score, Jsonb(answer), rejected, named, RECORD_EVERY if named else RECORD_AGAIN, cve],
        )
        db.record(conn, "cve", None)


def update_advisory(conn: psycopg.Connection, template: str) -> None:
    """GitHub's advisories, only for holes whose record names no fixed version."""
    wanted = "f.record_read_at IS NOT NULL AND NOT f.rejected AND NOT f.fixed"
    cve = _claim(conn, "ghsa", ADVISORY_INTERVAL, "advisory_next", wanted)
    if not cve:
        return
    try:
        url, answer = records.parse_advisories(_json(template.format(cve=cve)), cve)
    except Failure as failure:
        _failed(conn, "ghsa", cve, failure, "advisory_next", ADVISORY_REFUSED_PAUSE)
        return
    with conn.transaction():
        conn.execute(
            """UPDATE fixes SET advisory = %s, advisory_url = %s, fixed = %s,
                   advisory_next = now() + %s
               WHERE cve = %s""",
            [Jsonb(answer), url, url is not None, ADVISORY_EVERY, cve],
        )
        db.record(conn, "ghsa", None)


def due(conn: psycopg.Connection) -> bool:
    """True while a fact can be asked for now. GitHub's advisories don't count: one every
    90 seconds is a trickle that no single run waits for."""
    epss = f"SELECT 1 FROM cve_facts WHERE epss_next <= now() AND cve IN ({SHOWN}) LIMIT 1"
    picks = [epss, _pick("cve_facts", "nvd_next"), _pick("fixes", "record_next")]
    return any(conn.execute(query).fetchone() for query in picks)


def update(conn: psycopg.Connection, sources: dict) -> None:
    """Whatever is due now."""
    update_cisa(conn, sources["cisa"])
    update_epss(conn, sources["epss"])
    update_nvd(conn, sources["nvd"])
    # A deployment with its own list of sources may leave these two out.
    if "cve" in sources:
        update_record(conn, sources["cve"])
    if "ghsa" in sources:
        update_advisory(conn, sources["ghsa"])
