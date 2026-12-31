"""Where the news and the facts come from: the list in docs/brief.md (rule 28).

A deployment can replace the whole list with SOURCES_FILE, a YAML file with the
same keys as BRIEF. Nothing in a request can change an address.
"""

import os

import yaml


def _feed(source_id: str, name: str, topic: str, url: str, **extra) -> dict:
    return {"id": source_id, "name": name, "topic": topic, "url": url, **extra}


def _releases(source_id: str, name: str, url: str) -> dict:
    return _feed(source_id, name, "cloud", url)


def _github(source_id: str, product: str, repository: str) -> dict:
    """The releases of one repository, about every 2 hours (GitHub allows 60 requests an hour)."""
    url = f"https://api.github.com/repos/{repository}/releases?per_page=20"
    return _feed(
        source_id,
        f"{product} releases",
        "cloud",
        url,
        kind="github",
        product=product,
        repository=repository,
        every=115,
        headers={"Accept": "application/vnd.github+json"},
    )


def _status(source_id: str, name: str, kind: str, url: str) -> dict:
    return {"id": source_id, "name": name, "kind": kind, "url": url}


BRIEF = {
    "news": [
        _feed("bleepingcomputer", "BleepingComputer", "security",
              "https://www.bleepingcomputer.com/feed/"),
        _feed("krebs", "Krebs on Security", "security", "https://krebsonsecurity.com/feed/"),
        _feed("securityweek", "SecurityWeek", "security", "https://www.securityweek.com/feed/"),
        _feed("darkreading", "Dark Reading", "security", "https://www.darkreading.com/rss.xml"),
        _feed("therecord", "The Record", "security", "https://therecord.media/feed"),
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
              "https://www.microsoft.com/releasecommunications/api/v2/azure/rss", notices="azure"),
        _feed("kubernetes-blog", "Kubernetes Blog", "cloud", "https://kubernetes.io/feed.xml"),
        _feed("github-blog", "GitHub Blog", "cloud", "https://github.blog/feed/"),
        _feed("arstechnica", "Ars Technica", "cloud",
              "https://feeds.arstechnica.com/arstechnica/index"),
        _feed("wired", "WIRED", "cloud", "https://www.wired.com/feed/rss"),
        _feed("bbc-technology", "BBC Technology", "cloud",
              "https://feeds.bbci.co.uk/news/technology/rss.xml"),
        # Version 2.0: security
        _feed("thehackernews", "The Hacker News", "security",
              "https://feeds.feedburner.com/TheHackersNews"),
        _feed("sans-isc", "SANS ISC", "security", "https://isc.sans.edu/rssfeed_full.xml"),
        _feed("microsoft-security", "Microsoft Security Blog", "security",
              "https://www.microsoft.com/en-us/security/blog/feed/"),
        _feed("project-zero", "Google Project Zero", "security",
              "https://projectzero.google/feed.xml"),
        _feed("wiz", "Wiz", "security", "https://www.wiz.io/feed/rss.xml"),
        _feed("unit42", "Unit 42", "security", "https://unit42.paloaltonetworks.com/feed/"),
        _feed("talos", "Cisco Talos", "security", "https://blog.talosintelligence.com/rss/"),
        _feed("ubuntu-notices", "Ubuntu Security", "security",
              "https://ubuntu.com/security/notices/rss.xml"),
        _feed("debian-security", "Debian Security", "security",
              "https://www.debian.org/security/dsa"),
        _feed("schneier", "Schneier on Security", "security",
              "https://www.schneier.com/feed/atom/"),
        # AI
        _feed("deepmind", "Google DeepMind", "ai", "https://deepmind.google/blog/rss.xml"),
        _feed("simonwillison", "Simon Willison", "ai",
              "https://simonwillison.net/atom/everything/"),
        _feed("latent-space", "Latent Space", "ai", "https://latent.space/feed"),
        _feed("import-ai", "Import AI", "ai", "https://importai.substack.com/feed"),
        # Cloud and DevOps
        _feed("aws-blog", "AWS News Blog", "cloud", "https://aws.amazon.com/blogs/aws/feed/"),
        _feed("azure-blog", "Azure Blog", "cloud",
              "https://azure.microsoft.com/en-us/blog/feed/"),
        _feed("azure-devops-blog", "Azure DevOps Blog", "cloud",
              "https://devblogs.microsoft.com/devops/feed/"),
        _feed("cncf", "CNCF", "cloud", "https://www.cncf.io/feed/"),
        _feed("newstack", "The New Stack", "cloud", "https://thenewstack.io/feed/"),
        _feed("infoq", "InfoQ", "cloud", "https://feed.infoq.com/"),
        _feed("hashicorp", "HashiCorp", "cloud", "https://www.hashicorp.com/blog/feed.xml"),
        _feed("docker", "Docker", "cloud", "https://www.docker.com/feed/"),
        _feed("grafana", "Grafana", "cloud", "https://grafana.com/blog/index.xml"),
        _feed("gitlab", "GitLab", "cloud", "https://about.gitlab.com/atom.xml"),
        _feed("cloudflare-blog", "Cloudflare", "cloud", "https://blog.cloudflare.com/rss/"),
        # Every headline of this feed is only a date.
        _feed("gcp-releases", "Google Cloud release notes", "cloud",
              "https://docs.cloud.google.com/feeds/gcp-release-notes.xml",
              prefix="Google Cloud release notes: "),
        _feed("databricks-releases", "Databricks release notes", "cloud",
              "https://docs.databricks.com/aws/en/feed.xml", notices="databricks"),
        # Tech
        _feed("lwn", "LWN", "cloud", "https://lwn.net/headlines/rss"),
        _feed("phoronix", "Phoronix", "cloud", "https://www.phoronix.com/rss.php"),
        _feed("theverge", "The Verge", "cloud", "https://www.theverge.com/rss/index.xml"),
        _feed("techmeme", "Techmeme", "cloud", "https://www.techmeme.com/feed.xml"),
        _feed("stackoverflow", "Stack Overflow Blog", "cloud",
              "https://stackoverflow.blog/feed/"),
        # News about new versions
        _releases("github-changelog", "GitHub Changelog",
                  "https://blog.github.com/changelog/feed/"),
        _releases("nodejs-releases", "Node.js releases",
                  "https://nodejs.org/en/feed/releases.xml"),
        _releases("postgresql-news", "PostgreSQL news", "https://www.postgresql.org/news.rss"),
        _releases("python-blog", "Python blog", "https://blog.python.org/feeds/posts/default"),
        _releases("go-blog", "Go blog", "https://go.dev/blog/feed.atom"),
        _releases("rust-blog", "Rust blog", "https://blog.rust-lang.org/feed.xml"),
        _github("kubernetes-releases", "Kubernetes", "kubernetes/kubernetes"),
        _github("terraform-releases", "Terraform", "hashicorp/terraform"),
        _github("argocd-releases", "Argo CD", "argoproj/argo-cd"),
        _github("helm-releases", "Helm", "helm/helm"),
        _github("grafana-releases", "Grafana", "grafana/grafana"),
        _github("claudecode-releases", "Claude Code", "anthropics/claude-code"),
        # Version 2.1
        _feed("helpnetsecurity", "Help Net Security", "security",
              "https://www.helpnetsecurity.com/feed/"),
        _feed("datadog-labs", "Datadog Security Labs", "security",
              "https://securitylabs.datadoghq.com/rss/feed.xml"),
        # Not security: most posts are about AWS itself. One that names a CVE still is.
        _feed("aws-security-blog", "AWS Security Blog", "cloud",
              "https://aws.amazon.com/blogs/security/feed/"),
        _feed("aws-architecture", "AWS Architecture Blog", "cloud",
              "https://aws.amazon.com/blogs/architecture/feed/"),
        _feed("aws-containers", "AWS Containers Blog", "cloud",
              "https://aws.amazon.com/blogs/containers/feed/"),
        _feed("aks-blog", "AKS Blog", "cloud", "https://blog.aks.azure.com/rss.xml"),
        _feed("fabric-blog", "Microsoft Fabric Blog", "cloud",
              "https://blog.fabric.microsoft.com/en-us/blog/feed/"),
        _feed("mistral", "Mistral", "ai", "https://mistral.ai/rss.xml"),
        _github("terraform-aws-releases", "Terraform AWS provider",
                "hashicorp/terraform-provider-aws"),
        _github("terraform-azurerm-releases", "Terraform Azure provider",
                "hashicorp/terraform-provider-azurerm"),
    ],
    # Open incidents and planned work of the providers (rule 56).
    "status": [
        _status("aws-status", "AWS", "aws", "https://status.aws.amazon.com/rss/all.rss"),
        _status("azure-status", "Azure", "azure",
                "https://azure.status.microsoft/en-us/status/feed/"),
        _status("gcp-status", "Google Cloud", "google",
                "https://status.cloud.google.com/incidents.json"),
        _status("github-status", "GitHub", "statuspage",
                "https://www.githubstatus.com/history.atom"),
        _status("cloudflare-status", "Cloudflare", "statuspage",
                "https://www.cloudflarestatus.com/history.atom"),
        _status("claude-status", "Claude", "statuspage", "https://status.claude.com/history.atom"),
        _status("openai-status", "OpenAI", "incidentio", "https://status.openai.com/history.atom"),
        _status("hashicorp-status", "HashiCorp", "incidentio",
                "https://status.hashicorp.com/history.atom"),
        _status("gitlab-status", "GitLab", "statusio",
                "https://api.status.io/1.0/status/5b36dc6502d06804c08349f7"),
    ],
    # Posts that people discuss. They are never news items (rules against noise, 4).
    "community": [
        {"id": "hackernews", "name": "Hacker News", "kind": "hackernews",
         "url": "https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=200"
                "&numericFilters=points%3E50,created_at_i%3E{since}"},
        {"id": "lobsters", "name": "Lobsters", "kind": "lobsters",
         "url": "https://lobste.rs/rss", "every": 115},  # minutes: every 2nd hourly run
    ],
    "cisa": "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
    "epss": "https://api.first.org/data/v1/epss?cve={cve}",
    "nvd": "https://services.nvd.nist.gov/rest/json/cves/2.0?cveId={cve}",
    "endoflife": "https://endoflife.date/api/v1/products/full",
    # Fixed versions and severity (step 6). GitHub is only asked where the record names no fix.
    "cve": "https://cveawg.mitre.org/api/cve/{cve}",
    "ghsa": "https://api.github.com/advisories?cve_id={cve}",
}  # fmt: skip

FACT_NAMES = {
    "cisa": "CISA known exploited vulnerabilities",
    "cve": "cve.org",
    "ghsa": "GitHub Advisory Database",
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
