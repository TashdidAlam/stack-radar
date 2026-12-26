"""3a-7 and 3a-18: finding tools, and mistakes in tools.yaml."""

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
    names = [
        "AWS", "Amazon EC2", "Amazon EKS", "Amazon RDS", "Amazon S3", "AWS Lambda", "Azure",
        "Azure Kubernetes Service", "Google Cloud", "Kubernetes", "Docker", "containerd", "Helm",
        "Argo CD", "Terraform", "NGINX", "Prometheus", "Grafana", "GitHub", "GitHub Actions",
        "GitLab", "Jenkins", "Linux", "Ubuntu", "Debian", "Windows", "macOS", "Python", "Node.js",
        "Go", "Java", "Rust", "PHP", "React", "PostgreSQL", "MySQL", "Redis", "MongoDB",
        "Databricks", "OpenSSL", "Chrome", "OpenAI", "Claude", "Gemini", "Hugging Face",
    ]  # fmt: skip
    assert sorted(tool.name for tool in known_tools) == sorted(names)
    assert {tool.name for tool in known_tools if tool.ambiguous} == {"Go", "Rust", "React", "Helm"}


@pytest.mark.parametrize(
    ("entries", "message"),
    [
        ([{"id": "a", "name": "A"}, {"id": "a", "name": "B"}], r"entry 2 .*'a'.*double id"),
        ([{"id": "a"}], r"entry 1 .*id 'a'.*'name' is missing"),
        ([{"name": "A"}], r"entry 1 .*name 'A'.*'id' is missing"),
        ([{"id": "a", "name": "A", "speling": []}], r"entry 1 .*unknown keys"),
        ([{"id": "a", "name": "A", "spellings": "x"}], r"'spellings' must be a list"),
    ],
)
def test_a_mistake_names_the_entry(tmp_path, entries, message):
    path = tmp_path / "tools.yaml"
    path.write_text(yaml.safe_dump(entries))
    with pytest.raises(tools.ToolFileError, match=message):
        tools.load(path)
