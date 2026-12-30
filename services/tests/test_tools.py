"""3a-7 and 3a-18: finding tools, and mistakes in tools.yaml."""

import json
import re
from pathlib import Path

import pytest
import yaml

from common import tools
from fetcher.feeds import find_cves


def found(known, headline, snippet=""):
    return tools.find(known, headline, snippet, bool(find_cves(headline, snippet)))


@pytest.mark.parametrize(
    ("headline", "expected"),
    [
        ("Go to market faster", []),
        ("Go 1.26 is out", ["go"]),
        ("go 1.26 laps of the track", []),
        ("Attackers react to Docker flaw", ["docker"]),
        ("GitHub Actions adds caching", ["github-actions"]),
        ("JavaScript news", []),
        ("Critical flaw in React", []),
        ("Critical flaw in React, CVE-2026-0001", ["react"]),
        ("Attackers React to Docker flaw CVE-2026-0001", ["docker"]),
        ("Go to 1.26 laps", []),
        ("Golang adds a new collector", ["go"]),
        ("The Go compiler gets faster", ["go"]),
        ("Rust never sleeps", []),
        ("Helm 4.1 ships", ["helm"]),
        ("Who is at the helm now", []),
        ("Azure Kubernetes Service gets an update", ["azure-kubernetes-service"]),
        ("GitHub and GitHub Actions are down", ["github", "github-actions"]),
        ("AWS Lambda and AWS", ["aws", "aws-lambda"]),
        ("docker, KUBERNETES and postgres", ["docker", "kubernetes", "postgresql"]),
        ("A review of Monty Python", []),
        ("Monty Python fans learn Python", ["python"]),
        ("Dockerfile tips", []),
    ],
)
def test_headline(known_tools, headline, expected):
    assert found(known_tools, headline) == expected


def test_snippet_counts_and_a_cve_in_it_counts_for_the_headline(known_tools):
    assert found(known_tools, "A flaw", "It hits NGINX servers.") == ["nginx"]
    assert found(known_tools, "Flaw in React", "Tracked as CVE-2026-0001.") == ["react"]


def test_the_list_of_rule_12(known_tools):
    assert 90 <= len(known_tools) <= 100
    assert len({tool.name.casefold() for tool in known_tools}) == len(known_tools)
    assert {tool.group for tool in known_tools} == set(tools.GROUPS)
    assert {tool.name for tool in known_tools if tool.ambiguous} == {
        "Go", "Rust", "React", "Helm", "Snowflake",
    }  # fmt: skip


def web(name):
    return (Path(__file__).resolve().parents[2] / "web" / "src" / name).read_text(encoding="utf-8")


def test_the_web_app_knows_every_group_logo_and_tool_of_a_set(known_tools):
    groups = re.findall(r"^  \['([a-z]+)', '", web("stack.ts"), re.MULTILINE)
    assert tuple(groups) == tools.GROUPS
    logos = web("logos.ts")
    for tool in known_tools:
        if tool.logo and tool.logo.startswith("devicon:"):
            assert f"  '{tool.logo}': " in logos, tool.id
        elif tool.logo:
            assert f"  {tool.logo}: " in logos, tool.id
    ids = {tool.id for tool in known_tools}
    for ready in json.loads(web("sets.json")):
        assert set(ready["tools"]) <= ids, ready["name"]


@pytest.mark.parametrize(
    ("headline", "expected"),
    [
        ("Cisco IOS XE flaw is being exploited", ["cisco"]),
        ("Apple ships iOS 27.1", ["ios"]),
        ("Franz Kafka wrote it first", []),
        ("Kafka 4.3 adds tiered storage", ["apache-kafka"]),
        ("Cisco Talos finds a new botnet", []),
        ("Improve airflow in your server room", []),
        ("The MySQL Server 9.6 release", ["mysql"]),
        ("Microsoft SQL Server patch", ["sql-server"]),
        ("ASP.NET Core flaw, CVE-2026-0002", ["dotnet"]),
        ("Visit example.net today", []),
        ("Snowflakes fall in the south", []),
        ("Azure AD sign-ins fail", ["entra-id"]),
        ("GitHub Copilot gets agents", ["github-copilot"]),
        ("Ivanti and Fortinet warn of FortiOS attacks", ["fortinet", "ivanti"]),
        ("Red Hat Enterprise Linux 11 is out", ["rhel"]),
    ],
)
def test_the_new_tools_stay_narrow(known_tools, headline, expected):
    assert found(known_tools, headline) == expected


@pytest.mark.parametrize(
    ("entries", "message"),
    [
        (
            [{"id": "a", "name": "A", "group": "ai"}, {"id": "a", "name": "B", "group": "ai"}],
            r"entry 2 .*'a'.*double id",
        ),
        ([{"id": "a"}], r"entry 1 .*id 'a'.*'name' is missing"),
        ([{"name": "A"}], r"entry 1 .*name 'A'.*'id' is missing"),
        ([{"id": "a", "name": "A", "speling": []}], r"entry 1 .*unknown keys"),
        (
            [{"id": "a", "name": "A", "group": "ai", "spellings": "x"}],
            r"'spellings' must be a list",
        ),
        ([{"id": "a", "name": "A"}], r"'group' is missing"),
        ([{"id": "a", "name": "A", "group": "ai", "logo": "../x"}], r"'logo' is not"),
    ],
)
def test_a_mistake_names_the_entry(tmp_path, entries, message):
    path = tmp_path / "tools.yaml"
    path.write_text(yaml.safe_dump(entries))
    with pytest.raises(tools.ToolFileError, match=message):
        tools.load(path)


# Step 4: wrong and missed matches found on real headlines and on the running portal.


@pytest.mark.parametrize(
    ("headline", "expected"),
    [
        # The singular was taken for GitHub.
        ("Issue with AWS Lambda Deploy GitHub Action", ["aws-lambda", "github-actions"]),
        # A reader who chose OpenAI or Claude did not see these.
        ("GPT-6.2 Cyber is really good at make-me-root exploit chains", ["openai"]),
        ("Introducing GPT-Live-1.2 with full-duplex video", ["openai"]),
        ("How teams across MIXI build software with Codex", ["openai"]),
        ("Anthropic releases new Sonnet and Opus models", ["claude"]),
        # OpenAI's own feed writes a non-breaking hyphen.
        ("Introducing GPT\u20116.3 Astra", ["openai"]),
        # Verbs before the name must not hide it.
        ("Hackers exploit Windows SMB flaw", ["windows"]),
        ("Patch Windows now", ["windows"]),
        # A maintenance window is not Windows.
        ("Amazon RDS adds flexible maintenance windows", ["amazon-rds"]),
    ],
)
def test_names_a_reader_knows(known_tools, headline, expected):
    assert found(known_tools, headline) == expected


def test_a_hole_from_the_kubernetes_cve_feed_affects_kubernetes(conn, put, match):
    # As in the feed: the headline is the number, the text names the part, not Kubernetes.
    put(
        "kubernetes-cve",
        "CVE-2026-153061",
        "cluster-api-provider-azure: AzureClusterIdentity allows acting as another identity",
        topic="security",
    )
    match()
    assert "kubernetes" in conn.execute("SELECT tools FROM items").fetchone()["tools"]


@pytest.mark.parametrize(
    ("headline", "expected"),
    [
        # The new spellings must not take ordinary words or other products.
        ("Opus 1.6 audio codec released", []),
        ("Converting a disk from MBR to a GPT partition table", []),
        ("Models get longer context windows", []),
        ("Claude Sonnet 5.6 is available", ["claude"]),
        ("GitHub actions against fake stars", ["github-actions"]),
    ],
)
def test_the_new_spellings_stay_narrow(known_tools, headline, expected):
    assert found(known_tools, headline) == expected


@pytest.mark.parametrize(
    ("headline", "expected"),
    [
        ("Kubernetes v1.38: The Lotus of the Heart", True),
        ("Kubernetes 1.38 is out", True),
        ("Go 1.26 is out", True),
        ("Kubernetes 1.38.1 is out", False),  # a patch release
        ("Kubernetes adds a feature in 1.38", False),
        ("Windows 11 gets a new menu", False),  # no minor or major version
        ("Ready, set, go 1.26 laps", False),
    ],
)
def test_what_names_a_release(known_tools, headline, expected):
    assert tools.names_release(known_tools, headline) is expected
