"""3a-8: which items are one story (rules 13 to 17)."""

import itertools
import json
from pathlib import Path
from urllib.parse import urlsplit

import pytest

from common import db
from matcher import grouping
from matcher.queue import process_one

HEADLINE = "Hackers breach water plant control systems across Europe"
SIMILAR = "Hackers breach control systems of water plants across Europe"
ALSO = "Hackers breach water plant control systems"


def members(found):
    return sorted(sorted(i["source_id"] + ":" + i["headline"] for i in s["items"]) for s in found)


def test_the_same_cve_from_two_sites(put, stories):
    put("a", "Printer flaw CVE-2026-1111 found")
    put("b", "Something entirely different", snippet="About CVE-2026-1111.", hours_ago=200)
    (story,) = stories()
    assert [i["source_id"] for i in story["items"]] == ["b", "a"]  # rule 17: the earliest first
    assert story["urgency"] == "unknown"


def test_a_set_of_cves_must_be_the_same(put, stories):
    put("a", "Printer flaw CVE-2026-1111")
    put("b", "Printer flaws CVE-2026-1111 and CVE-2026-2222")
    assert len(stories()) == 2


def test_similar_headlines_within_48_hours(put, stories):
    put("a", HEADLINE, hours_ago=1)
    put("b", SIMILAR.replace("plants", "plant"), hours_ago=49)
    assert len(stories()) == 1


def test_similar_headlines_49_hours_apart(put, stories):
    put("a", HEADLINE, hours_ago=1)
    put("b", SIMILAR.replace("plants", "plant"), hours_ago=50)
    assert len(stories()) == 2


@pytest.mark.parametrize(
    ("first", "second"),
    [
        # another number
        (
            "Kubernetes 1.34 released with many new features",
            "Kubernetes 1.35 released with many new features",
        ),  # fmt: skip
        # other tools
        (
            "Big outage hits Docker customers across Europe",
            "Big outage hits GitHub customers across Europe",
        ),  # fmt: skip
        # only 3 shared words
        ("Big cloud outage", "Big cloud outage again"),
        # 4 shared words of 9
        ("Acme buys rival firm in secret deal", "Acme buys rival firm today reports say loudly"),
        # different sets of CVEs
        (HEADLINE + " CVE-2026-1111", HEADLINE + " CVE-2026-2222"),
    ],
)
def test_kept_apart(put, stories, first, second):
    put("a", first)
    put("b", second)
    assert len(stories()) == 2


def test_two_similar_headlines_of_one_site(put, stories):
    put("a", HEADLINE)
    put("a", SIMILAR.replace("plants", "plant"))
    assert len(stories()) == 2


def test_one_of_them_may_name_no_cve(put, stories):
    put("a", HEADLINE, snippet="Tracked as CVE-2026-1111.")
    put("b", HEADLINE)
    assert len(stories()) == 1


def test_an_item_must_fit_every_item_of_the_story(put, stories):
    put("a", HEADLINE)
    put("b", ALSO)
    put("a", SIMILAR.replace("plants", "plant"))  # same site as the first
    assert len(stories()) == 2


def test_it_joins_the_most_similar_story(put, stories):
    put("a", "Acme ships faster database engine for large teams now")
    put("a", "Acme ships faster database engine for small teams")
    put("b", "Acme ships faster database engine for small teams today")
    assert [
        "a:Acme ships faster database engine for small teams",
        "b:Acme ships faster database engine for small teams today",
    ] in members(stories())


@pytest.mark.parametrize("order", list(itertools.permutations(range(3))))
def test_a_clear_group_does_not_depend_on_the_order(put, match, stories, order):
    items = [("a", HEADLINE), ("b", ALSO), ("c", HEADLINE + " today")]
    for n in order:
        put(*items[n])
        match()
    assert len(stories()) == 1


def test_a_story_older_than_14_days_takes_no_new_item(conn, put, match, stories):
    put("a", "Flaw CVE-2026-1111 in a router")
    match()
    conn.execute("UPDATE items SET published_at = now() - interval '15 days'")
    put("b", "Router bug CVE-2026-1111 patched")
    found = stories()
    assert [len(s["items"]) for s in found] == [1]
    assert found[0]["items"][0]["source_id"] == "b"


def test_a_correction_can_move_an_item_to_another_story(client, put, stories):
    put("a", HEADLINE, key="x")
    put("b", ALSO, key="y")
    (together,) = stories()
    put("b", "Unrelated news about a new phone", key="y")
    apart = stories()
    assert len(apart) == 2
    assert together["id"] in {s["id"] for s in apart}
    assert client.get(f"/api/stories/{together['id']}").status_code == 200


def match_while_it_waits(conn, match, corrected):
    """Match the rest while this correction waits for another try, as after an error."""
    conn.execute(
        "UPDATE items SET retry_at = now() + interval '1 hour' WHERE headline = %s", [corrected]
    )
    match()
    conn.execute("UPDATE items SET retry_at = now() WHERE headline = %s", [corrected])


def together(found, first, second):
    return any({first, second} <= {i["headline"] for i in s["items"]} for s in found)


def test_no_joining_through_an_item_that_waits_after_a_correction(conn, put, match, stories):
    put("a", HEADLINE, key="x")
    put("b", ALSO, key="y")
    match()
    put("b", "Flaw CVE-2026-9999 in a phone", key="y")  # corrected, still in the old story
    put("c", "Patch for CVE-2026-9999 is out")
    match_while_it_waits(conn, match, "Flaw CVE-2026-9999 in a phone")
    found = stories()
    assert not together(found, HEADLINE, "Patch for CVE-2026-9999 is out")


def test_an_item_that_waits_after_a_correction_blocks_nothing(conn, put, match, stories):
    put("a", "Router flaw CVE-2026-1111", key="x")
    put("b", "Attack on CVE-2026-1111 seen", key="y")
    match()
    put("b", "Attack on CVE-2026-2222 seen", key="y")  # corrected: it was the other hole
    put("c", "Fix for CVE-2026-1111 released")
    match_while_it_waits(conn, match, "Attack on CVE-2026-2222 seen")
    found = stories()
    assert together(found, "Router flaw CVE-2026-1111", "Fix for CVE-2026-1111 released")
    assert len(found) == 2


def test_no_block_by_headline_either(conn, put, match, stories):
    put("a", HEADLINE, key="x")
    put("b", ALSO, key="y")
    match()
    put("b", "Unrelated news about a new phone", key="y")
    put("c", HEADLINE + " today")
    match_while_it_waits(conn, match, "Unrelated news about a new phone")
    assert together(stories(), HEADLINE, HEADLINE + " today")


def test_a_story_keeps_its_id_when_all_its_items_are_corrected(put, stories):
    put("a", HEADLINE, key="x")
    put("b", ALSO, key="y")
    (before,) = stories()
    put("a", HEADLINE + " now", key="x")
    put("b", ALSO + " now", key="y")
    (after,) = stories()
    assert after["id"] == before["id"]


# A correction and a new item about the same thing: the story keeps its ID.

SAME_STORY = {
    "by CVE": ("Router flaw CVE-2026-1111", "Attack on CVE-2026-1111 seen"),
    "by headline": (HEADLINE, ALSO),
}


@pytest.mark.parametrize("by", SAME_STORY)
def test_a_new_item_does_not_take_the_story_over(put, stories, by):
    first, new = SAME_STORY[by]
    put("a", first, key="x")
    (before,) = stories()
    put("b", new)  # in the queue before the correction
    put("a", first + " today", key="x")
    (after,) = stories()
    assert after["id"] == before["id"]
    assert len(after["items"]) == 2


def test_nor_when_all_its_items_are_corrected(put, stories):
    put("a", HEADLINE, key="x")
    put("b", ALSO, key="y")
    (before,) = stories()
    put("c", HEADLINE + " today")
    put("a", HEADLINE + " now", key="x")
    put("b", ALSO + " now", key="y")
    (after,) = stories()
    assert after["id"] == before["id"]
    assert len(after["items"]) == 3


@pytest.mark.parametrize("by", SAME_STORY)
def test_nor_while_another_copy_holds_the_correction(
    database, conn, put, match, stories, known_tools, by
):
    first, new = SAME_STORY[by]
    put("a", first, key="x")
    (before,) = stories()
    put("a", first + " today", key="x")
    put("b", new)
    with db.connect() as other, other.transaction():
        other.execute("SELECT * FROM items WHERE source_id = 'a' FOR UPDATE")
        assert process_one(conn, known_tools) is False  # the new item has to wait
    (after,) = stories()
    assert after["id"] == before["id"]
    assert len(after["items"]) == 2


def test_nor_when_the_correction_arrives_while_the_new_item_is_matched(
    database, put, stories, monkeypatch
):
    put("a", "Router flaw CVE-2026-1111", key="x")
    (before,) = stories()
    put("b", "Attack on CVE-2026-1111 seen")
    search = grouping._by_cves

    def correct_first(connection, item):
        monkeypatch.setattr(grouping, "_by_cves", search)
        with db.connect() as other:
            other.execute(
                """UPDATE items SET headline = headline || ' today', pending_since = now(),
                       retry_at = now() WHERE source_id = 'a'"""
            )
        return search(connection, item)

    monkeypatch.setattr(grouping, "_by_cves", correct_first)
    stories()  # the new item is put off
    (after,) = stories()
    assert after["id"] == before["id"]
    assert len(after["items"]) == 2


# Step 4: real headlines of two sites. https://www.bleepingcomputer.com/news/security/
# microsoft-shares-mitigations-for-unpatched-windows-smb-flaw/ and
# https://www.theregister.com/security/2026/12/24/apply-mitigations-now-for-this-unpatched-windows-smb-bug/5318418


def test_the_windows_smb_hole_is_one_story(put, stories):
    put("bleepingcomputer", "Microsoft shares mitigations for unpatched Windows SMB flaw")
    put("theregister", "Apply mitigations now for this unpatched Windows SMB bug", hours_ago=7)
    assert len(stories()) == 1


@pytest.mark.parametrize(
    ("first", "second"),
    [
        # The closest real pairs that are not joined.
        (
            "Alleged ShinyHunters Members Indicted as Murder-for-Hire Details Emerge",
            "Alleged ShinyHunters Members, BreachForums Founders Indicted",
        ),
        (
            "Issue with Amazon RDS for Oracle - Oracle Database December 2026 Critical Security "
            "Patch Update (CVE-2026-127507, CVE-2026-127506, CVE-2026-127508)",
            "Amazon RDS for Oracle now supports the December 2026 Monthly Recommended Patch",
        ),
        (
            "Introducing GPT‑6.2 Cyber and cyber-critical models in Daybreak",
            "Daybreak Red: GPT-6.2 Cyber from OpenAI is now available on Amazon Bedrock",
        ),
        # A roundup that mentions the hole is not the story about it.
        (
            "In Other News: RSA Quantum Research, Polish Energy Firms Hacked, "
            "Unpatched Windows SMB Flaw",
            "Apply mitigations now for this unpatched Windows SMB bug",
        ),
    ],
)
def test_close_real_headlines_stay_apart(put, stories, first, second):
    put("a", first)
    put("b", second)
    assert len(stories()) == 2


def test_words_for_a_hole_count_as_one():
    for word in ("bug", "hole", "vulnerability", "flaw"):
        assert grouping.words(f"Router {word}") == ["flaw", "router"]


def test_of_all_real_headlines_only_the_smb_pair_is_similar():
    rows = json.loads(Path(__file__).with_name("headlines.json").read_text(encoding="utf-8"))
    smb = {
        "Microsoft shares mitigations for unpatched Windows SMB flaw",
        "Apply mitigations now for this unpatched Windows SMB bug",
    }
    # Two items of one site are never grouped (rule 14). AWS announces many instance
    # types with almost the same words.
    sites = {row["headline"]: urlsplit(row["link"]).netloc for row in rows}
    headlines = set(sites) | smb
    similar = [
        {a, b}
        for a, b in itertools.combinations(sorted(headlines), 2)
        if (a not in sites or sites.get(a) != sites.get(b))
        and grouping.similarity(grouping.words(a), grouping.words(b))
    ]
    assert similar == [smb]
