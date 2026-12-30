"""The status pages: their page for people, and the tools they are about."""

# `groups` are groups of tools.yaml whose tools run on this provider.
PROVIDERS = {
    "aws-status": {
        "page": "https://health.aws.amazon.com/health/status",
        "tools": ("aws",),
        "groups": ("aws",),
    },
    "azure-status": {
        "page": "https://azure.status.microsoft/en-us/status",
        "tools": ("azure",),
        "groups": ("azure",),
    },
    "gcp-status": {"page": "https://status.cloud.google.com/", "tools": ("google-cloud",)},
    "github-status": {
        "page": "https://www.githubstatus.com/",
        "tools": ("github", "github-actions", "github-copilot"),
    },
    "cloudflare-status": {"page": "https://www.cloudflarestatus.com/", "tools": ("cloudflare",)},
    "claude-status": {"page": "https://status.claude.com/", "tools": ("claude",)},
    "openai-status": {"page": "https://status.openai.com/", "tools": ("openai",)},
    "hashicorp-status": {
        "page": "https://status.hashicorp.com/",
        "tools": ("terraform", "hashicorp-vault"),
    },
    "gitlab-status": {"page": "https://status.gitlab.com/", "tools": ("gitlab",)},
}
