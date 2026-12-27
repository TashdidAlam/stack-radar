# Brief

Stack Radar is a news portal for security, AI and cloud news. You tell it which tools you use, and it answers one question first: does any of today's news affect me?

It runs on a laptop with Docker. For one demo it also runs for a few hours on Amazon EKS, and then the cluster is destroyed.

This file holds the decisions of the owner. The agents write `docs/spec.md` and `docs/api.yaml` from it. If the spec and the brief disagree, the brief wins.

## What a reader can do

1. Read the latest news, filtered by security, AI and cloud. Each headline opens the original site.
2. Choose the tools they use, with a version where it matters. The choice stays in their browser, and so do the stories marked as done.
3. See first what affects these tools, with the most urgent on top. Plain news doesn't push the rest of the page away, and a story can be marked as done.
4. See for each security hole: how severe it is, how likely an attack is, and if attackers already use it.
5. See one card per story, with links to all sites that wrote about it.
6. See which of their versions soon lose support.

## No AI model

The app calls no AI model and needs no paid service. Matching and grouping are plain rules that a person can read and correct.

## Services

| Service | Job |
|---|---|
| `fetcher` | Runs on a schedule, reads the sources, hands on new items. One broken source doesn't stop the others |
| `matcher` | Takes the new items: finds tools and CVE numbers, adds the urgency data, groups items about the same story |
| `api` | Gives stories, tools and support dates to the web app. Read-only |
| `web` | The pages |

Several copies of `matcher` can run at once. An item that arrives twice still ends up once.

## Sources

**News**

| Topic | Feeds |
|---|---|
| Security | `https://www.bleepingcomputer.com/feed/`, `https://krebsonsecurity.com/feed/`, `https://www.securityweek.com/feed/`, `https://www.darkreading.com/rss.xml`, `https://therecord.media/feed`, `https://www.theregister.com/security/headlines.atom` (redirects to `api.theregister.com`), `https://aws.amazon.com/security/security-bulletins/rss/feed/`, `https://kubernetes.io/docs/reference/issues-security/official-cve-feed/feed.xml` |
| AI | `https://openai.com/news/rss.xml`, `https://blog.google/technology/ai/rss/`, `https://huggingface.co/blog/feed.xml`, `https://techcrunch.com/category/artificial-intelligence/feed/`, `https://www.technologyreview.com/feed/` |
| Cloud and tech | `https://aws.amazon.com/about-aws/whats-new/recent/feed/`, `https://www.microsoft.com/releasecommunications/api/v2/azure/rss`, `https://kubernetes.io/feed.xml`, `https://github.blog/feed/`, `https://feeds.arstechnica.com/arstechnica/index`, `https://www.wired.com/feed/rss`, `https://feeds.bbci.co.uk/news/technology/rss.xml` |

**Facts**

| Question | Source |
|---|---|
| Do attackers already use it? | CISA: `https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json` |
| How likely is an attack? | EPSS: `https://api.first.org/data/v1/epss?cve=<id>` |
| How severe is it? | NVD: `https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=<id>`. It limits the number of requests, so keep the answers |
| When does support end? | `https://endoflife.date/api/<product>.json` |

## Fixed choices

| Area | Choice |
|---|---|
| Services | Python with FastAPI, `uv`, `pytest`, `ruff` |
| Web | React with TypeScript, built with Vite |
| Data and job queue | PostgreSQL. No second system for the queue |
| Known tools | One file, `tools.yaml`, with about 40 tools: names, other spellings, words that must not match |
| Local run | `docker compose up --build`, nothing else needed |
| Deployment | One Helm chart, Terraform for AWS. The database runs in the cluster |

## Rules for other people's content

- Keep only the headline, the link, the date, the source and a snippet of at most 200 characters without formatting. Never the article, never a picture.
- Every card names its source and links to it.
- Read a feed at most every 30 minutes, and use what the server says about unchanged content.
- Test data in the repo is made up, or holds headlines and links only.

## Left out on purpose

Login, comments, a search engine, email, a daily digest, export to Obsidian, an incident timeline, a service mesh, Argo CD, a monitoring stack, more than one environment. Don't prepare for them either.

## Done means

- [x] `docker compose up --build` starts the portal on a fresh clone, and real news appears after the first run of `fetcher`
- [x] A reader chooses tools and sees what affects them first
- [x] On 100 real headlines, labelled by hand, at least 90 get the right tools
- [x] 10,000 made-up items with repeats, three copies of `matcher`, one of them killed on the way: every item is there exactly once
- [x] Missing urgency data is shown as "unknown", never as harmless
- [x] Harmful content in a feed can't run in the browser or stop a service
- [x] The same result on EKS, and no AWS resource of the demo is left afterwards

## Steps

One step is one thread and one pull request. A step starts when the pull requests before it are merged.

| Step | Agents | Result |
|---|---|---|
| 1. Spec | `pm` | `docs/spec.md` with numbered acceptance criteria per step, `docs/api.yaml` |
| 2. Screens | `ui-designer` | `docs/design/`: one HTML prototype of all screens, colours, sizes |
| 3a. Backend | `backend` | `services/`, `tools.yaml`, `docker-compose.yml`, tests |
| 3b. Web | `frontend` | `web/`, built against `docs/api.yaml` |
| 4. Break it | `qa`, `security` | Browser tests, the headline test, the 10,000-item test, an attack report, and the fixes |
| 5. Platform | `devops` | Helm chart, Terraform, workflows, a test on a throwaway cluster in GitHub Actions |
| 6. Demo day | `devops`, `qa`, `pm` | One run on EKS with the 10,000-item test, pictures, README, everything destroyed |

Steps 3a and 3b can run at the same time. All other steps run one after the other.
