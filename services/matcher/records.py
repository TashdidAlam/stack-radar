"""What a CVE record and a GitHub advisory say about fixed versions. All of it is untrusted.

A wrong all-clear is worse than a false alarm, so a version is only "fixed" where the source
says so in a clear form. Everything else stays "not known".
"""

import re

from common.download import Failure
from fetcher.feeds import plain

MAX_PRODUCTS = 20
MAX_VERSIONS = 12
MAX_ROWS = 2000  # entries looked at in one record
MAX_NAME = 100

# A version number: it starts with a digit, and has a dot unless it is a short number.
VERSION = re.compile(r"v?[0-9][0-9A-Za-z._+~:-]{0,39}")
# Many records write the range as text: "< 2.0.1" or ">= 1.0, <= 3.1".
RANGE = re.compile(r"(?:>=?\s*[^\s,]+\s*,\s*)?(<=?)\s*([^\s,]+)")
CVSS = {"cvssV4_0": 4.0, "cvssV3_1": 3.1, "cvssV3_0": 3.0, "cvssV2_0": 2.0}
ADVISORY = re.compile(r"https://github\.com/advisories/GHSA(-[0-9a-z]{4}){3}")


def version(value) -> str | None:
    """A version number, or None for "*", a commit hash, free text and the like."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not VERSION.fullmatch(text):
        return None
    digits = text.removeprefix("v")
    if "." not in digits:
        return text if digits.isdigit() and len(digits) <= 6 and int(digits) else None
    parts = digits.split(".")
    if "x" in (part.lower() for part in parts) or not re.search("[1-9]", digits):
        return None
    return text


def _name(value) -> str:
    if not isinstance(value, str):
        return ""
    text = plain(value[: MAX_NAME * 4], MAX_NAME)
    return "" if text.lower() in ("n/a", "unknown", "unspecified") else text


def _product_name(entry: dict) -> str:
    vendor, product = _name(entry.get("vendor")), _name(entry.get("product"))
    product = product or _name(entry.get("packageName"))
    if vendor and product and not product.lower().startswith(vendor.lower()):
        return plain(f"{vendor} {product}", MAX_NAME)
    return product


def _entries(entry: dict):
    """(fixed, last version with the hole, unclear) of each line of one affected product."""
    default = entry.get("defaultStatus")
    rows = entry.get("versions")
    rows = [r for r in rows[:MAX_ROWS] if isinstance(r, dict)] if isinstance(rows, list) else []
    if not rows and default != "unaffected":
        yield None, None, True
    for row in rows:
        kind, status = row.get("versionType"), row.get("status")
        if kind == "git":  # commits, not versions
            continue
        first, below, up_to = row.get("version"), row.get("lessThan"), row.get("lessThanOrEqual")
        if status == "unaffected":
            # The Linux kernel names the fix of each branch this way: from 6.1.5 to "6.1.*".
            branch = isinstance(up_to, str) and up_to.endswith(".*")
            if (branch and str(first).startswith(up_to[:-1])) or kind == "original_commit_for_fix":
                if found := version(first):
                    yield found, None, False
            continue
        if status != "affected":
            yield None, None, True
            continue
        changes = row.get("changes")
        changed = [
            found
            for change in (changes[:MAX_ROWS] if isinstance(changes, list) else [])
            if isinstance(change, dict)
            and change.get("status") == "unaffected"
            and (found := version(change.get("at")))
        ]
        for found in changed:
            yield found, None, False
        if below is None and up_to is None and isinstance(first, str):
            if match := RANGE.fullmatch(first.strip()):
                operator, number = match.groups()
                below, up_to = (number, None) if operator == "<" else (None, number)
        if found := version(below):
            yield found, None, False
        elif not changed:
            yield None, version(up_to), True


def _collect(products: list[tuple[str, str | None, str | None, bool]]) -> dict:
    """The lines of all products as one answer, products that have a fix first."""
    found: dict[str, dict] = {}
    more = False
    for name, fixed, last, unclear in products:
        if not name:
            continue
        if name not in found:
            if len(found) >= MAX_PRODUCTS:
                more = True
                continue
            found[name] = {"name": name, "fixed": [], "last_affected": [], "partial": False}
        product = found[name]
        for key, value in (("fixed", fixed), ("last_affected", last)):
            if value and value not in product[key]:
                if len(product[key]) < MAX_VERSIONS:
                    product[key].append(value)
                else:
                    more = True
        product["partial"] = product["partial"] or unclear
    ordered = sorted(found.values(), key=lambda p: not p["fixed"])
    return {"products": ordered, "more": more}


def has_fix(answer: dict | None) -> bool:
    return bool(answer) and any(p["fixed"] for p in answer["products"])


def _metrics(container) -> list[tuple[float, float]]:
    """(CVSS version, score) of each score of one container of a record."""
    metrics = container.get("metrics") if isinstance(container, dict) else None
    scores = []
    for entry in metrics[:50] if isinstance(metrics, list) else []:
        for key, rank in CVSS.items():
            values = entry.get(key) if isinstance(entry, dict) else None
            score = values.get("baseScore") if isinstance(values, dict) else None
            if type(score) in (int, float) and 0 <= score <= 10:
                scores.append((rank, float(score)))
    return scores


def parse_record(data, cve: str) -> tuple[float | None, dict, bool]:
    """The score, the fixed versions and whether the record was rejected. Raises Failure."""
    try:
        meta = data["cveMetadata"]
        if meta["cveId"] != cve:
            raise Failure("unreadable", "another record")
        if meta.get("state") != "PUBLISHED":
            return None, {"products": [], "more": False}, True
        containers = data["containers"]
        cna = containers["cna"]
        adp = containers.get("adp")
        affected = cna.get("affected")
        affected = affected[:MAX_ROWS] if isinstance(affected, list) else []
        lines = [
            (_product_name(entry), *line)
            for entry in affected
            if isinstance(entry, dict)
            for line in _entries(entry)
        ]
        # The score of the one who reported the hole counts; others only without it.
        scores = _metrics(cna) or [
            s for other in (adp[:10] if isinstance(adp, list) else []) for s in _metrics(other)
        ]
    except (KeyError, TypeError, AttributeError, ValueError) as error:
        raise Failure("unreadable", str(error)) from error
    return (max(scores)[1] if scores else None), _collect(lines), False


def parse_advisories(data, cve: str) -> tuple[str | None, dict]:
    """The address and the fixed versions of the advisory about the CVE. Raises Failure."""
    if not isinstance(data, list):
        raise Failure("unreadable", "not a list of advisories")
    for advisory in data[:10]:
        if not isinstance(advisory, dict) or advisory.get("withdrawn_at"):
            continue
        url = advisory.get("html_url")
        rows = advisory.get("vulnerabilities")
        if (
            advisory.get("cve_id") != cve
            or not isinstance(url, str)
            or not ADVISORY.fullmatch(url)
            or not isinstance(rows, list)
        ):
            continue
        lines = []
        for row in rows[:MAX_ROWS]:
            package = row.get("package") if isinstance(row, dict) else None
            if not isinstance(package, dict):
                continue
            fixed = version(row.get("first_patched_version"))
            lines.append((_name(package.get("name")), fixed, None, not fixed))
        answer = _collect(lines)
        if has_fix(answer):
            return url, answer
    return None, {"products": [], "more": False}
