"""Facts about a security hole and what they mean (rules 18 to 25)."""

from datetime import date

ORDER = ["exploited", "high", "unknown", "lower", "news"]
SUPPORT_ORDER = ["ended", "ends_soon", "unknown", "supported"]


def severity(score: float | None) -> str:
    if score is None:
        return "unknown"
    for limit, word in ((9.0, "critical"), (7.0, "high"), (4.0, "medium")):
        if score >= limit:
            return word
    return "low" if score > 0 else "none"


def of_cve(exploited: str, score: float | None, probability: float | None) -> str:
    """The first level of rule 21 that fits."""
    if exploited == "yes":
        return "exploited"
    if (score is not None and score >= 7.0) or (probability is not None and probability >= 0.10):
        return "high"
    if exploited == "unknown" or score is None or probability is None:
        return "unknown"
    return "lower"


def of_story(levels: list[str], topics: list[str]) -> str:
    if levels:
        return min(levels, key=ORDER.index)
    return "unknown" if "security" in topics else "news"


def support(version: str, eol: str | bool | None, today: date) -> dict:
    """One ToolVersion of docs/api.yaml. `eol` is the value of endoflife.date."""
    state, ends_on, days_left = "unknown", None, None
    if eol is True:
        state = "ended"
    elif eol is False:
        state = "supported"
    elif isinstance(eol, str):
        try:
            end = date.fromisoformat(eol)
        except ValueError:
            pass
        else:
            ends_on, days_left = end.isoformat(), (end - today).days
            state = "ended" if days_left < 0 else "ends_soon" if days_left <= 90 else "supported"
    return {
        "version": version,
        "support": state,
        "support_ends_on": ends_on,
        "days_left": days_left,
    }
