"""3a-9 and 3a-17: the levels of rule 21, the scores of rule 18, the states of rule 24."""

from datetime import date, timedelta

import pytest
from conftest import nvd

from common import urgency
from matcher.facts import nvd_score


@pytest.mark.parametrize(
    ("exploited", "score", "probability", "level"),
    [
        ("yes", None, None, "exploited"),
        ("yes", 1.0, 0.0, "exploited"),
        ("no", 7.0, 0.0, "high"),
        ("no", 2.0, 0.10, "high"),
        ("no", 9.8, None, "high"),
        ("no", None, 0.5, "high"),
        ("unknown", 9.8, 0.0, "high"),
        ("unknown", 2.0, 0.01, "unknown"),
        ("no", None, 0.01, "unknown"),
        ("no", 2.0, None, "unknown"),
        ("unknown", None, None, "unknown"),
        ("no", 6.9, 0.0999, "lower"),
        ("no", 0.0, 0.0, "lower"),
    ],
)
def test_level_of_a_cve(exploited, score, probability, level):
    assert urgency.of_cve(exploited, score, probability) == level


@pytest.mark.parametrize(
    ("levels", "topics", "level"),
    [
        (["lower", "unknown", "high"], ["security"], "high"),
        (["unknown", "exploited"], ["security"], "exploited"),
        ([], ["security", "cloud"], "unknown"),
        ([], ["cloud"], "news"),
    ],
)
def test_level_of_a_story(levels, topics, level):
    assert urgency.of_story(levels, topics) == level


@pytest.mark.parametrize(
    ("score", "word"),
    [
        (None, "unknown"),
        (0.0, "none"),
        (0.1, "low"),
        (4.0, "medium"),
        (7.0, "high"),
        (9.0, "critical"),
    ],  # fmt: skip
)
def test_severity_words(score, word):
    assert urgency.severity(score) == word


def test_nvds_own_score_comes_first():
    data = nvd("CVE-2026-1", ("vendor@example.com", "4.0", 6.9), ("nvd@nist.gov", "3.1", 9.8))
    assert nvd_score(data, "CVE-2026-1") == 9.8
    assert urgency.severity(9.8) == "critical"


def test_the_newest_version_counts():
    own = nvd("CVE-2026-1", ("nvd@nist.gov", "2.0", 10.0), ("nvd@nist.gov", "3.1", 5.0))
    assert nvd_score(own, "CVE-2026-1") == 5.0
    others = nvd("CVE-2026-1", ("v@example.com", "3.1", 9.0), ("w@example.com", "4.0", 6.0))
    assert nvd_score(others, "CVE-2026-1") == 6.0


def test_no_score_rejected_and_not_known():
    assert nvd_score(nvd("CVE-2026-1"), "CVE-2026-1") is None
    rejected = nvd("CVE-2026-1", ("nvd@nist.gov", "3.1", 9.8), status="Rejected")
    assert nvd_score(rejected, "CVE-2026-1") is None
    assert nvd_score({"vulnerabilities": []}, "CVE-2026-1") is None


TODAY = date(2026, 6, 15)


def day(offset):
    return (TODAY + timedelta(days=offset)).isoformat()


@pytest.mark.parametrize(
    ("eol", "state", "days_left"),
    [
        (day(0), "ends_soon", 0),
        (day(90), "ends_soon", 90),
        (day(91), "supported", 91),
        (day(-1), "ended", -1),
        (True, "ended", None),
        (False, "supported", None),
        (None, "unknown", None),
        ("soon", "unknown", None),
    ],
)
def test_support(eol, state, days_left):
    result = urgency.support("1", eol, TODAY)
    assert (result["support"], result["days_left"]) == (state, days_left)
    assert (result["support_ends_on"] is None) == (days_left is None)
