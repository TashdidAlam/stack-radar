"""tools.yaml: loading it, and finding its tools in a text (rules 7 to 10)."""

import re
from dataclasses import dataclass
from pathlib import Path

import yaml

DEFAULT_FILE = Path(__file__).resolve().parents[2] / "tools.yaml"
ID_PATTERN = re.compile(r"[a-z0-9][a-z0-9-]{0,49}")
KEYS = {"id", "name", "spellings", "not", "ambiguous", "eol", "group", "logo"}
# The groups of My stack. web/src/stack.ts holds their headings, in this order.
GROUPS = (
    "cloud", "aws", "azure", "containers", "iac", "cicd", "monitoring", "network", "os",
    "languages", "data", "apps", "ai",
)  # fmt: skip
LOGO_PATTERN = re.compile(r"(devicon:)?[a-z0-9]+")
# A feed about one tool: its items affect the tool without naming it (rule 7).
FEED_TOOLS = {
    "kubernetes-cve": "kubernetes",
    "ubuntu-notices": "ubuntu",
    "debian-security": "debian",
    "gcp-releases": "google-cloud",
    "databricks-releases": "databricks",
    "aks-blog": "azure-kubernetes-service",
    "fabric-blog": "microsoft-fabric",
}


# Feeds write a hyphen in many ways: "GPT‑6" must match "GPT-6".
DASHES = str.maketrans(dict.fromkeys("\u2010\u2011\u2012\u2013\u2014\u2015\u2212", "-"))


class ToolFileError(ValueError):
    """tools.yaml has a mistake. The message names the entry."""


def _phrase(text: str) -> re.Pattern:
    words = r"\s+".join(re.escape(word) for word in text.split())
    return re.compile(rf"(?<!\w){words}(?!\w)", re.IGNORECASE)


@dataclass(frozen=True)
class Tool:
    id: str
    name: str
    group: str
    logo: str | None
    eol: str | None
    ambiguous: bool
    name_pattern: re.Pattern
    spelling_patterns: tuple[re.Pattern, ...]
    not_patterns: tuple[re.Pattern, ...]


def _strings(entry: dict, key: str, label: str) -> list[str]:
    value = entry.get(key, [])
    if not isinstance(value, list) or not all(isinstance(v, str) and v.strip() for v in value):
        raise ToolFileError(f"{label}: '{key}' must be a list of texts")
    return value


def load(path: str | Path | None = None) -> list[Tool]:
    path = Path(path or DEFAULT_FILE)
    entries = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(entries, list) or not entries:
        raise ToolFileError(f"{path}: must be a list of tools")
    tools, seen = [], set()
    for number, entry in enumerate(entries, start=1):
        if not isinstance(entry, dict):
            raise ToolFileError(f"{path}: entry {number} is not a tool")
        label = f"{path}: entry {number} (id {entry.get('id')!r}, name {entry.get('name')!r})"
        tool_id, name, eol = entry.get("id"), entry.get("name"), entry.get("eol")
        if not isinstance(tool_id, str) or not ID_PATTERN.fullmatch(tool_id):
            raise ToolFileError(f"{label}: 'id' is missing or not valid")
        if tool_id in seen:
            raise ToolFileError(f"{label}: double id")
        if not isinstance(name, str) or not name.strip():
            raise ToolFileError(f"{label}: 'name' is missing")
        if unknown := set(entry) - KEYS:
            raise ToolFileError(f"{label}: unknown keys {sorted(map(str, unknown))}")
        if eol is not None and not (isinstance(eol, str) and ID_PATTERN.fullmatch(eol)):
            raise ToolFileError(f"{label}: 'eol' is not a product name")
        group, logo = entry.get("group"), entry.get("logo")
        if group not in GROUPS:
            raise ToolFileError(f"{label}: 'group' is missing or not known")
        if logo is not None and not (isinstance(logo, str) and LOGO_PATTERN.fullmatch(logo)):
            raise ToolFileError(f"{label}: 'logo' is not a logo name")
        if not isinstance(entry.get("ambiguous", False), bool):
            raise ToolFileError(f"{label}: 'ambiguous' must be true or false")
        seen.add(tool_id)
        tools.append(
            Tool(
                id=tool_id,
                name=name,
                group=group,
                logo=logo,
                eol=eol,
                ambiguous=entry.get("ambiguous", False),
                name_pattern=_phrase(name),
                spelling_patterns=tuple(map(_phrase, _strings(entry, "spellings", label))),
                not_patterns=tuple(map(_phrase, _strings(entry, "not", label))),
            )
        )
    return tools


VERSION_AFTER = re.compile(r"\s+v?\d+(?:\.\d+)*(?!\w)")


def _name_counts(tool: Tool, text: str, match: re.Match, names_cve: bool) -> bool:
    """Rule 8: a name that is also a normal word needs more than the word."""
    if not tool.ambiguous:
        return True
    if match.group() != tool.name:
        return False
    return names_cve or VERSION_AFTER.match(text, match.end()) is not None


def _find_in(tools: list[Tool], text: str, names_cve: bool) -> set[str]:
    text = text.translate(DASHES)
    found = []  # (start, end, tool id)
    for tool in tools:
        matches = [
            m for m in tool.name_pattern.finditer(text) if _name_counts(tool, text, m, names_cve)
        ]
        for pattern in tool.spelling_patterns:
            matches.extend(pattern.finditer(text))
        if not matches:
            continue
        blocked = [m.span() for p in tool.not_patterns for m in p.finditer(text)]
        for match in matches:
            start, end = match.span()
            if not any(a <= start and end <= b for a, b in blocked):
                found.append((start, end, tool.id))
    # The longest name wins (rule 10).
    taken: list[tuple[int, int]] = []
    result = set()
    for start, end, tool_id in sorted(found, key=lambda f: (f[0] - f[1], f[0])):
        if any(start < b and a < end and (a, b) != (start, end) for a, b in taken):
            continue
        taken.append((start, end))
        result.add(tool_id)
    return result


def find(
    tools: list[Tool], headline: str, snippet: str, names_cve: bool, source: str = ""
) -> list[str]:
    """The IDs of the tools of an item, sorted: named in headline or snippet, or by its feed."""
    found = _find_in(tools, headline, names_cve) | _find_in(tools, snippet, names_cve)
    if source in FEED_TOOLS:
        found.add(FEED_TOOLS[source])
    return sorted(found)


# A tool and then its version, "Kubernetes v1.38" or "Go 1.26". Not a patch, "1.38.1".
RELEASE = re.compile(r"\s+v?\d+\.\d+(?!\.?\w)")


def names_release(tools: list[Tool], headline: str) -> bool:
    """Does the headline name a tool with a minor or major version?"""
    headline = headline.translate(DASHES)
    return any(
        RELEASE.match(headline, match.end())
        and (not tool.ambiguous or match.group() == tool.name or pattern != tool.name_pattern)
        for tool in tools
        for pattern in (tool.name_pattern, *tool.spelling_patterns)
        for match in pattern.finditer(headline)
    )
