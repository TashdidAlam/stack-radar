"""Where the news and the facts come from: the list in docs/brief.md (rule 28).

A deployment can replace the whole list with SOURCES_FILE, a YAML file with the
same keys as BRIEF. Nothing in a request can change an address.
"""

import os

import yaml


def _feed(source_id: str, name: str, topic: str, url: str) -> dict:
    return {"id": source_id, "name": name, "topic": topic, "url": url}


BRIEF = {
    "news": [
        _feed("bleepingcomputer", "BleepingComputer", "security",
              "https://www.bleepingcomputer.com/feed/"),
        _feed("krebs", "Krebs on Security", "security", "https://krebsonsecurity.com/feed/"),
        _feed("securityweek", "SecurityWeek", "security", "https://www.securityweek.com/feed/"),
        _feed("darkreading", "Dark Reading", "security", "https://www.darkreading.com/rss.xml"),
        _feed("therecord", "The Record", "security", "https://therecord.media/feed"),
        _feed("theregister", "The Register", "security",
              "https://www.theregister.com/security/headlines.atom"),
        _feed("aws-bulletins", "AWS Security Bulletins", "security",
              "https://aws.amazon.com/security/security-bulletins/rss/feed/"),
        _feed("kubernetes-cve", "Kubernetes CVE Feed", "security",
              "https://kubernetes.io/docs/reference/issues-security/official-cve-feed/feed.xml"),
        _feed("openai", "OpenAI", "ai", "https://openai.com/news/rss.xml"),
        _feed("google-ai", "Google AI", "ai", "https://blog.google/technology/ai/rss/"),
        _feed("huggingface", "Hugging Face", "ai", "https://huggingface.co/blog/feed.xml"),
        _feed("techcrunch-ai", "TechCrunch AI", "ai",
              "https://techcrunch.com/category/artificial-intelligence/feed/"),
        _feed("technologyreview", "MIT Technology Review", "ai",
              "https://www.technologyreview.com/feed/"),
        _feed("aws-whats-new", "AWS What's New", "cloud",
              "https://aws.amazon.com/about-aws/whats-new/recent/feed/"),
        _feed("azure-updates", "Azure Updates", "cloud",
              "https://www.microsoft.com/releasecommunications/api/v2/azure/rss"),
        _feed("kubernetes-blog", "Kubernetes Blog", "cloud", "https://kubernetes.io/feed.xml"),
        _feed("github-blog", "GitHub Blog", "cloud", "https://github.blog/feed/"),
        _feed("arstechnica", "Ars Technica", "cloud",
              "https://feeds.arstechnica.com/arstechnica/index"),
        _feed("wired", "WIRED", "cloud", "https://www.wired.com/feed/rss"),
        _feed("bbc-technology", "BBC Technology", "cloud",
              "https://feeds.bbci.co.uk/news/technology/rss.xml"),
    ],
    "cisa": "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
    "epss": "https://api.first.org/data/v1/epss?cve={cve}",
    "nvd": "https://services.nvd.nist.gov/rest/json/cves/2.0?cveId={cve}",
    "endoflife": "https://endoflife.date/api/{product}.json",
}  # fmt: skip

FACT_NAMES = {
    "cisa": "CISA known exploited vulnerabilities",
    "endoflife": "endoflife.date",
    "epss": "FIRST EPSS",
    "nvd": "NVD",
}


def sources() -> dict:
    path = os.environ.get("SOURCES_FILE")
    if not path:
        return BRIEF
    with open(path, encoding="utf-8") as file:
        return yaml.safe_load(file)
