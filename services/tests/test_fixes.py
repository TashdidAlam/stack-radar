"""Fixed versions (step 6): the CVE record, GitHub's advisory as second source, hostile answers
and the upgrade of a database of step 5."""

from pathlib import Path

import pytest
from conftest import as_json, nvd

from common import config, db
from matcher import facts, records

CVE = "CVE-2026-4242"
ADVISORY = "https://github.com/advisories/GHSA-abcd-1234-wxyz"


def record(*affected, cve=CVE, state="PUBLISHED", score=None, adp=None) -> dict:
    cna: dict = {"affected": list(affected)}
    if score is not None:
        cna["metrics"] = [{"cvssV3_1": {"baseScore": score}}]
    containers = {"cna": cna}
    if adp is not None:
        containers["adp"] = [{"metrics": [{"cvssV3_1": {"baseScore": adp}}]}]
    return {"cveMetadata": {"cveId": cve, "state": state}, "containers": containers}


def affected(*versions, product="Router", vendor="Acme", default="unaffected") -> dict:
    return {
        "vendor": vendor,
        "product": product,
        "defaultStatus": default,
        "versions": list(versions),
    }


def line(version="0", status="affected", **more) -> dict:
    return {"version": version, "status": status, **more}


def only(data) -> dict:
    """The one product of a record."""
    (product,) = records.parse_record(data, CVE)[1]["products"]
    return product


def advisory(*rows, url=ADVISORY, cve=CVE, **more) -> list:
    vulnerabilities = [
        {"package": {"ecosystem": "pip", "name": name}, "first_patched_version": fixed}
        for name, fixed in rows
    ]
    return [{"cve_id": cve, "html_url": url, "vulnerabilities": vulnerabilities, **more}]


@pytest.mark.parametrize(
    ("entry", "fixed", "last", "partial"),
    [
        (line(lessThan="1.2.3"), ["1.2.3"], [], False),
        (line(lessThanOrEqual="1.2.2"), [], ["1.2.2"], True),
        (line("< 2.0.1"), ["2.0.1"], [], False),
        (line(">= 1.0, < 2.0.1"), ["2.0.1"], [], False),
        (line("<= 3.1"), [], ["3.1"], True),
        (line("1.0.0"), [], [], True),
        (line(changes=[{"at": "1.4.2", "status": "unaffected"}]), ["1.4.2"], [], False),
        # Not a version: never an all-clear.
        (line(lessThan="*"), [], [], True),
        (line(lessThan="unspecified"), [], [], True),
        (line(lessThan="9f8a1c2d3e4b5a6978"), [], [], True),
        (line(lessThan="1a2b3c4"), [], [], True),
        (line(lessThan="0"), [], [], True),
        (line(lessThan="0.0.0"), [], [], True),
        (line(lessThan="5.x"), [], [], True),
        (line(lessThan="2.0 AND 4.7"), [], [], True),
        (line("< 1.2, >= 2.0, < 2.3"), [], [], True),
        (line(status="unknown", lessThan="1.2"), [], [], True),
    ],
)
def test_only_a_clear_version_is_fixed(entry, fixed, last, partial):
    product = only(record(affected(entry)))
    assert (product["fixed"], product["last_affected"], product["partial"]) == (
        fixed,
        last,
        partial,
    )


def test_the_branches_of_the_linux_kernel():
    product = only(
        record(
            affected(line("1da177e4c3f4", lessThan="c36d4e32", versionType="git")),
            affected(
                line("5.10"),
                line("0", "unaffected", lessThan="5.10", versionType="semver"),
                line("6.1.5", "unaffected", lessThanOrEqual="6.1.*", versionType="semver"),
                line("6.12", "unaffected", versionType="original_commit_for_fix"),
                default="affected",
            ),
        )
    )
    assert product["fixed"] == ["6.1.5", "6.12"]
    assert product["partial"] is True


def test_products_without_a_fix_stay_in_the_answer():
    answer = records.parse_record(
        record(
            affected(line(lessThan="2.0"), product="Fixed one"),
            affected(product="Open one", default="affected"),
            affected(product="Not this one"),
        ),
        CVE,
    )[1]
    assert [(p["name"], p["fixed"]) for p in answer["products"]] == [
        ("Acme Fixed one", ["2.0"]),
        ("Acme Open one", []),
    ]


def test_scores_of_the_record():
    assert records.parse_record(record(score=7.5, adp=9.9), CVE)[0] == 7.5
    assert records.parse_record(record(adp=9.9), CVE)[0] == 9.9
    assert records.parse_record(record(score="10"), CVE)[0] is None
    assert records.parse_record(record(score=11), CVE)[0] is None
    assert records.parse_record(record(state="REJECTED", score=9.0), CVE) == (
        None,
        {"products": [], "more": False},
        True,
    )


@pytest.mark.parametrize(
    "data",
    [
        None,
        [],
        "text",
        {},
        {"cveMetadata": {"cveId": "CVE-2000-1", "state": "PUBLISHED"}},
        {"cveMetadata": {"cveId": CVE, "state": "PUBLISHED"}, "containers": []},
        {"cveMetadata": {"cveId": CVE, "state": "PUBLISHED"}, "containers": {"cna": "x"}},
    ],
)
def test_an_answer_that_is_no_record_is_unreadable(data):
    with pytest.raises(records.Failure):
        records.parse_record(data, CVE)


def test_a_hostile_record_stays_small_and_plain():
    nasty = "<img src=x onerror=alert(1)>\x00‮ ```dataview " + "A" * 5000
    versions = [line(lessThan=f"1.{n}") for n in range(3000)]
    broken = [
        None,
        7,
        {"versions": "no"},
        {"product": ["a"], "versions": [None, {"changes": 5, "status": "affected"}]},
        {"vendor": {}, "product": 3, "versions": [line(lessThan={"a": 1})]},
        {"product": "n/a", "vendor": "n/a", "versions": [line(lessThan="1.0")]},
    ]
    many = [affected(line(lessThan="1.0"), product=f"P{n}") for n in range(300)]
    answer = records.parse_record(
        record(*broken, affected(*versions, product=nasty, vendor=nasty), *many), CVE
    )[1]
    assert len(answer["products"]) <= records.MAX_PRODUCTS and answer["more"] is True
    for product in answer["products"]:
        assert len(product["name"]) <= records.MAX_NAME
        # Text stays text ("<img" is shown as typed), but nothing hidden stays in it.
        assert "\x00" not in product["name"] and "\n" not in product["name"]
        assert "‮" not in product["name"]
        assert len(product["fixed"]) <= records.MAX_VERSIONS


def test_the_advisory_is_only_taken_in_its_exact_form():
    url, answer = records.parse_advisories(advisory(("flask", "2.0.1"), ("other", None)), CVE)
    assert url == ADVISORY
    assert [(p["name"], p["fixed"], p["partial"]) for p in answer["products"]] == [
        ("flask", ["2.0.1"], False),
        ("other", [], True),
    ]
    for bad in (
        advisory(("flask", "2.0.1"), url="javascript:alert(1)"),
        advisory(("flask", "2.0.1"), url="https://evil.example/GHSA-abcd-1234-wxyz"),
        advisory(("flask", "2.0.1"), url=ADVISORY + "/../x"),
        advisory(("flask", "2.0.1"), cve="CVE-2000-1"),
        advisory(("flask", "2.0.1"), withdrawn_at="2026-01-01T00:00:00Z"),
        advisory(("flask", "everything")),
        [],
        [None, 3],
    ):
        assert records.parse_advisories(bad, CVE)[0] is None
    with pytest.raises(records.Failure):
        records.parse_advisories({"message": "rate limit"}, CVE)


# --- from the source to the api ------------------------------------------------


def update(conn):
    facts.update(conn, config.sources())


def later(conn):
    conn.execute("UPDATE sources SET not_before = 'epoch'")
    conn.execute("UPDATE fixes SET record_next = 'epoch', advisory_next = 'epoch'")


@pytest.fixture
def story(put, stories):
    put("a", f"Router flaw {CVE}")
    stories()

    def story():
        (one,) = stories()
        return one["cves"][0]

    return story


def test_the_record_gives_version_and_score_before_nvd(conn, feed_server, story):
    before = story()
    assert before["fix"] == {
        "read": False,
        "rejected": False,
        "source": None,
        "url": None,
        "products": [],
        "more": False,
    }
    feed_server.routes[f"/cve/{CVE}"] = as_json(record(affected(line(lessThan="4.2")), score=9.1))
    update(conn)
    cve = story()
    assert (cve["cvss_score"], cve["cvss_from"], cve["urgency"]) == (9.1, "record", "high")
    assert cve["fix"]["source"] == "record"
    assert cve["fix"]["url"] == f"https://www.cve.org/CVERecord?id={CVE}"
    assert cve["fix"]["products"][0]["fixed"] == ["4.2"]
    # NVD's score comes first once it is there.
    feed_server.routes["/nvd"] = as_json(nvd(CVE, ("nvd@nist.gov", "3.1", 5.0)))
    later(conn)
    conn.execute("UPDATE cve_facts SET nvd_next = 'epoch'")
    update(conn)
    cve = story()
    assert (cve["cvss_score"], cve["cvss_from"]) == (5.0, "nvd")
    assert "/ghsa" not in feed_server.paths()


def test_github_is_asked_only_where_the_record_names_no_fix(conn, feed_server, story):
    feed_server.routes[f"/cve/{CVE}"] = as_json(record(affected(line(lessThanOrEqual="4.1"))))
    feed_server.routes["/ghsa"] = as_json(advisory(("router", "4.2")))
    update(conn)  # the record
    later(conn)
    conn.execute("UPDATE fixes SET record_next = now() + interval '1 hour'")
    update(conn)  # the advisory
    fix = story()["fix"]
    assert (fix["source"], fix["url"]) == ("advisory", ADVISORY)
    assert fix["products"][0]["fixed"] == ["4.2"]
    # A later record that names the fix wins.
    feed_server.routes[f"/cve/{CVE}"] = as_json(record(affected(line(lessThan="4.3"))))
    later(conn)
    update(conn)
    assert story()["fix"]["source"] == "record"


def test_failures_keep_what_was_read(conn, feed_server, story):
    feed_server.routes[f"/cve/{CVE}"] = as_json(record(affected(line(lessThan="4.2"))))
    update(conn)
    for answer in ((500, {}, b"broken"), (200, {}, b"<html>"), (200, {}, b"[" * 100_000)):
        feed_server.routes[f"/cve/{CVE}"] = answer
        later(conn)
        update(conn)
        assert story()["fix"]["products"][0]["fixed"] == ["4.2"]
        state = conn.execute("SELECT state FROM sources WHERE id = 'cve'").fetchone()
        assert state["state"] == "failed"


def test_a_record_that_is_not_published_yet_is_no_failure(conn, story):
    update(conn)  # every address answers 404
    assert story()["fix"]["read"] is False
    assert conn.execute("SELECT state FROM sources WHERE id = 'cve'").fetchone()["state"] == "ok"
    wait = conn.execute("SELECT record_next - now() > interval '5 hours' AS w FROM fixes")
    assert wait.fetchone()["w"] is True


def test_github_refusing_is_not_asked_again_at_once(conn, feed_server, story):
    feed_server.routes[f"/cve/{CVE}"] = as_json(record(affected(line("1.0"))))
    feed_server.routes["/ghsa"] = (403, {}, b"rate limit")
    update(conn)
    later(conn)
    conn.execute("UPDATE fixes SET record_next = now() + interval '1 hour'")
    update(conn)
    wait = conn.execute(
        "SELECT not_before - now() > interval '25 minutes' AS w FROM sources WHERE id = 'ghsa'"
    ).fetchone()
    assert wait["w"] is True


def test_a_database_of_step_5_is_upgraded_without_losing_data(database, sources):
    common = Path(db.__file__).parent
    with db.connect() as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
        conn.execute("GRANT USAGE ON SCHEMA public TO PUBLIC")
        for script in ("schema.sql", "discussions.sql", "step5.sql"):
            conn.execute((common / script).read_text(encoding="utf-8"))
        conn.execute(
            """INSERT INTO items (source_id, feed_key, topic, headline, snippet, url)
               VALUES ('a', 'k', 'cloud', 'Kept', '', 'https://example.com/')"""
        )
        conn.execute("INSERT INTO cve_facts (cve, score) VALUES (%s, 7.0)", [CVE])
        db.prepare(conn, config.sources())
        db.prepare(conn, config.sources())  # a second start changes nothing
        assert conn.execute("SELECT headline FROM items").fetchone()["headline"] == "Kept"
        assert conn.execute("SELECT score FROM cve_facts").fetchone()["score"] == 7.0
        # The holes that were known are read at once.
        assert conn.execute("SELECT cve FROM fixes").fetchall() == [{"cve": CVE}]
        names = conn.execute("SELECT id FROM sources WHERE id IN ('cve', 'ghsa') ORDER BY id")
        assert [row["id"] for row in names] == ["cve", "ghsa"]
        conn.execute("SET ROLE radar_api")
        conn.execute("SELECT * FROM fixes")
        conn.execute("RESET ROLE")
