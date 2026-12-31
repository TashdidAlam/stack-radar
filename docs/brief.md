# Brief: version 2.0 and 2.1

Stack Radar is a news page for security, AI and cloud news. You tell it which tools you use, and it says what to do today.

**Goal:** the one page you open in the morning. After 30 seconds you know what to do today, and it looks good enough to show to others.

This file holds the decisions of the owner. If another document disagrees with it, this file wins. Versions 2.0 and 2.1 are finished; what 2.1 changed is in [Version 2.1](#version-21), and where the two differ, 2.1 wins. Version 1 is finished: `README.md` says what it does, `docs/spec.md` and `docs/api.yaml` how it behaves. A step that changes behaviour updates those two in the same pull request.

## Where it runs

Most of the time in Docker on the owner's laptop. The Helm chart keeps working and stays tested. There is no new demo on AWS in 2.0, and the security test there comes later. There is no public link. There is no paid service and no AI model.

## Pages

| Page | What it answers |
|---|---|
| Today | What do I have to do now, and what is new since my last visit? |
| News | What happened? A dense list with filters, search and saved stories |
| Community | What are people talking about? Hacker News and Lobsters |
| Versions | Which of my versions are old, what is the newest, and what gets switched off? |
| Status | Is it me or the cloud? Open incidents of the providers I use |
| My stack | Which tools do I use? |

- Today has three parts: the radar, the list of things to do beside it, and below them what is new since your last visit.
- A story opens in a panel beside the list. Every tool has its own page with its news, versions and incidents.
- `Ctrl+K` finds any story, tool or action.
- On the phone the pages sit in a bar at the bottom, and Status opens from Today.
- The top bar shows when the websites were last read, with a **refresh button** beside it. One click reads them again, each website at most every 30 minutes, and the page says how many new stories came.
- An open page **updates by itself**: it looks for new stories every minute. If you have scrolled down, the list stays where it is, and a line at the top says how many are new.

## What you can do with it

| When | What you get |
|---|---|
| Every morning | What is urgent and what is new since yesterday, in 30 seconds |
| A new hole is in the news | "On your list" or "not on your list", the version that fixes it, and a text to paste into a ticket |
| Something doesn't work | A look at the open incidents of AWS, Azure, GitHub and others |
| Planning an upgrade | Your version, its newest patch, the newest version, the end of support |
| A service gets switched off | Dates from Azure Updates and the Databricks release notes |
| Studying | All news of one tool on one page, saved stories as a reading list |
| Friday | The week as Markdown, to paste into a notes app |

## Look

The owner chose the design on 30 December 2026: `docs/design/today.html`. It opens from disk and shows Today with a sample tool list. Step 2 builds the app from it.

- **Layout of Today:** the list on the left, sorted by when (now, this week, later), and a large round radar on the right. The story panel opens over the radar, so the list stays in place. On the phone the radar comes first.
- **Buttons of a story:** Done takes it off the list, Save keeps it, Later hides it until tomorrow. Copy ticket text copies the facts and links as plain text. The app isn't connected to a ticket system.
- **One thing to remember:** a radar on Today. It has four sectors (security holes, new versions, end of support, outages) and three rings (now, this week, later). Each dot is one thing to do. The list beside it says the same in words, so nobody has to read the radar.
- **Everything else is calm:** rows instead of boxes, one typeface (Schibsted Grotesk, open licence), red and orange only for urgency. The colors are "Blue dial" (2.1): a blue radar that looks the same in light and dark, and blue for links and controls.
- **Light and dark** with a switch, and two row heights. Not a black page with one acid-green accent.
- **Motion:** the radar moves once when the page opens, and not at all if the system asks for less motion. Keys react at once.
- **Three ways to do everything:** a button, a key and the `Ctrl+K` menu. Keys: `j` and `k` to move, `e` done, `s` save, `z` later, `o` open, `/` search, `r` refresh. Done, saved and later can be undone.

These stay from version 1: the answer comes first, the urgency levels differ in shape and not only in colour, "unknown" never looks harmless, the choice of tools stays in the browser, and stories link to the original site instead of copying it.

## Rules against noise

They come in the same step as the new websites.

1. Adverts, webinars and sponsored posts are hidden.
2. One story is one row. Other articles and discussions about it hang under that row.
3. A community story shows up only above a number of points, or when it names one of your tools.
4. A community post never raises the urgency, never takes the place of a real headline, and adds no tools and no CVE numbers to a story. Only the data from CISA, the CVE records, NVD and EPSS decides what is urgent.
5. You can mute a website. But a story about one of your tools with a hole that attackers use is always shown: no rule and no mute hides it.
6. Each row says why you see it, for example "you use Kubernetes", and the page says how many stories are hidden.

## Security rules for 2.0

| New | What could go wrong | Rule |
|---|---|---|
| Headlines written by strangers | Code in a headline, or a fake warning in the place of a real one | Plain text only, links only to `http` and `https`, the real name of the website beside each link, and rule 4 above |
| The week as Markdown | Some notes apps run code inside Markdown. Obsidian with Dataview does | The export takes out backticks and escapes the other Markdown signs. A test pastes hostile headlines into a test vault |
| A link that carries your choice | It tells others which tools and versions you run | The choice stands behind the `#`, which the browser doesn't send to a server. Versions stay out of it |
| Fixed versions | A wrong all-clear is worse than a false alarm | Each one names and links its source. If the record is unclear, the page says "not known" |
| Mute and the noise rules | They could hide a real warning | Rule 5 above |
| The refresh button | Another website that is open in your browser could press it too | Only our own page may call it. Each website is still read at most every 30 minutes, so many clicks change nothing |

## No AI model

The app calls no AI model and needs no paid service. Matching and grouping are plain rules that a person can read and correct.

## Services

| Service | Job | New in 2.0 |
|---|---|---|
| `fetcher` | Runs on a schedule, reads the sources, hands on new items. One broken source doesn't stop the others | Readers for Hacker News, Lobsters, releases, status pages and CVE records. It looks at the clock every minute, so the news is fresh soon after the laptop wakes up, and it starts at once on the refresh button. On Kubernetes it runs on a schedule, so there the button only shows what is already collected |
| `matcher` | Takes the new items: finds tools and CVE numbers, adds the urgency data, groups items about the same story. Several copies can run at once, and an item that arrives twice still ends up once | About 90 tools instead of 45, the rules against noise, and the link between a story and its discussions |
| `api` | Gives stories, tools and support dates to the web app. Read-only | Answers for versions, incidents and community. The old ones stay. It passes the refresh button on to `fetcher` with a signal of the database (`NOTIFY`), so its database user still can't write |
| `web` | The pages | New pages, see above. The strict content rules of the page (CSP) stay and get two additions: our own typeface and the app file for the phone. Base UI's own style tags are switched off, because these rules block them |
| `db` | PostgreSQL, which is also the job queue | New tables for discussions, incidents and fixed versions. Today tables are only made in an empty database, so the start code learns to add them to an existing one. Items older than 90 days are deleted once their feed no longer lists them |

## Sources

**News of version 1**

| Topic | Feeds |
|---|---|
| Security | `https://www.bleepingcomputer.com/feed/`, `https://krebsonsecurity.com/feed/`, `https://www.securityweek.com/feed/`, `https://www.darkreading.com/rss.xml`, `https://therecord.media/feed`, `https://aws.amazon.com/security/security-bulletins/rss/feed/`, `https://kubernetes.io/docs/reference/issues-security/official-cve-feed/feed.xml` |
| AI | `https://openai.com/news/rss.xml`, `https://blog.google/technology/ai/rss/`, `https://huggingface.co/blog/feed.xml`, `https://techcrunch.com/category/artificial-intelligence/feed/`, `https://www.technologyreview.com/feed/` |
| Cloud and tech | `https://aws.amazon.com/about-aws/whats-new/recent/feed/`, `https://www.microsoft.com/releasecommunications/api/v2/azure/rss`, `https://kubernetes.io/feed.xml`, `https://github.blog/feed/`, `https://feeds.arstechnica.com/arstechnica/index`, `https://www.wired.com/feed/rss`, `https://feeds.bbci.co.uk/news/technology/rss.xml` |

**Facts of version 1**

| Question | Source |
|---|---|
| Do attackers already use it? | CISA: `https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json` |
| How likely is an attack? | EPSS: `https://api.first.org/data/v1/epss?cve=<id>` |
| How severe is it? | NVD: `https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=<id>`. It limits the number of requests, so keep the answers |
| When does support end? | `https://endoflife.date/api/v1/products/full` |

**New in 2.0** (55 websites, tested on 29 Dec 2026)

| Group | Websites |
|---|---|
| Community (2) | Hacker News, Lobsters |
| Security (10) | The Hacker News, SANS ISC, Microsoft Security Blog, Google Project Zero, Wiz, Unit 42, Cisco Talos, Ubuntu, Debian, Schneier on Security |
| AI (4) | Google DeepMind, Simon Willison, Latent Space, Import AI |
| Cloud and DevOps (13) | AWS News Blog, Azure Blog, Azure DevOps Blog, CNCF, The New Stack, InfoQ, HashiCorp, Docker, Grafana, GitLab, Cloudflare, release notes of Google Cloud and Databricks |
| Tech (5) | LWN, Phoronix, The Verge, Techmeme, Stack Overflow Blog |
| New versions (12) | GitHub releases of Kubernetes, Terraform, Argo CD, Helm, Grafana and Claude Code; GitHub Changelog, Node.js, PostgreSQL, Python, Go, Rust |
| Status pages (9) | AWS, Azure, Google Cloud, GitHub, Cloudflare, Claude, OpenAI, HashiCorp, GitLab |

```text
COMMUNITY
https://hacker-news.firebaseio.com/v0/topstories.json   (one story: /v0/item/<id>.json)
https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=200&numericFilters=points%3E50,created_at_i%3E<time>
                                                        (all stories over 50 points since <time>)
https://hn.algolia.com/api/v1/search?query=<article address>&restrictSearchableAttributes=url&tags=story
https://lobste.rs/rss
SECURITY
https://feeds.feedburner.com/TheHackersNews
https://isc.sans.edu/rssfeed_full.xml
https://www.microsoft.com/en-us/security/blog/feed/
https://projectzero.google/feed.xml
https://www.wiz.io/feed/rss.xml
https://unit42.paloaltonetworks.com/feed/
https://blog.talosintelligence.com/rss/
https://ubuntu.com/security/notices/rss.xml
https://www.debian.org/security/dsa
https://www.schneier.com/feed/atom/
AI
https://deepmind.google/blog/rss.xml
https://simonwillison.net/atom/everything/
https://latent.space/feed
https://importai.substack.com/feed
CLOUD AND DEVOPS
https://aws.amazon.com/blogs/aws/feed/
https://azure.microsoft.com/en-us/blog/feed/
https://devblogs.microsoft.com/devops/feed/
https://www.cncf.io/feed/
https://thenewstack.io/feed/
https://feed.infoq.com/
https://www.hashicorp.com/blog/feed.xml
https://www.docker.com/feed/
https://grafana.com/blog/index.xml
https://about.gitlab.com/atom.xml
https://blog.cloudflare.com/rss/
https://docs.cloud.google.com/feeds/gcp-release-notes.xml
https://docs.databricks.com/aws/en/feed.xml             (1,964 entries, 2.4 MB)
TECH
https://lwn.net/headlines/rss
https://www.phoronix.com/rss.php
https://www.theverge.com/rss/index.xml
https://www.techmeme.com/feed.xml
https://stackoverflow.blog/feed/
NEW VERSIONS
https://api.github.com/repos/<owner>/<repo>/releases  (github.com/robots.txt disallows *.atom, so the API)
  kubernetes/kubernetes, hashicorp/terraform, argoproj/argo-cd,
  helm/helm, grafana/grafana, anthropics/claude-code
https://blog.github.com/changelog/feed/
https://nodejs.org/en/feed/releases.xml
https://www.postgresql.org/news.rss
https://blog.python.org/feeds/posts/default
https://go.dev/blog/feed.atom
https://blog.rust-lang.org/feed.xml
https://endoflife.date/api/v1/products/full             (490 products, about 3 MB)
STATUS PAGES
https://status.aws.amazon.com/rss/all.rss
https://azure.status.microsoft/en-us/status/feed/       (empty when nothing is wrong)
https://status.cloud.google.com/incidents.json        (has start and end of each problem)
https://www.githubstatus.com/history.atom             (robots.txt disallows /api/)
https://www.cloudflarestatus.com/history.atom           (has planned work with future dates)
https://status.claude.com/history.atom
https://status.openai.com/history.atom
https://status.hashicorp.com/history.atom
https://api.status.io/1.0/status/5b36dc6502d06804c08349f7
                                                        (robots.txt disallows the /pages/ address)
FIXED VERSIONS
https://cveawg.mitre.org/api/cve/<CVE>                  (no login; lessThan = the fixed version,
                                                        lessThanOrEqual = the last version with the hole;
                                                        some records have a commit instead of a version)
https://api.github.com/advisories?cve_id=<CVE>          (second source, 60 requests an hour without login)
```

**New in 2.1** (10 websites, tested on 31 Dec 2026). The Register left, so there are 73 news feeds.

```text
SECURITY
https://www.helpnetsecurity.com/feed/
https://securitylabs.datadoghq.com/rss/feed.xml
CLOUD AND DEVOPS
https://aws.amazon.com/blogs/security/feed/             (topic cloud: most posts are about AWS
                                                        itself; one that names a CVE is security)
https://aws.amazon.com/blogs/architecture/feed/
https://aws.amazon.com/blogs/containers/feed/
https://blog.aks.azure.com/rss.xml                      (every post counts for Azure Kubernetes Service)
https://blog.fabric.microsoft.com/en-us/blog/feed/      (every post counts for Microsoft Fabric)
AI
https://mistral.ai/rss.xml
NEW VERSIONS
https://api.github.com/repos/<owner>/<repo>/releases
  hashicorp/terraform-provider-aws, hashicorp/terraform-provider-azurerm
```

- **Fixed versions and severity** come from the official CVE records, read at once. NVD is slow and often late, so it is not the only source.
- **New versions:** the endoflife.date API gives the newest version, its date and a link for almost every tool on the list, but not for AWS Lambda, AKS and Chrome.
- **Hacker News:** one request brings all stories of the last 24 hours with more than 50 points. Our own tool rules find the tools in them, because the search is too loose.
- **Left out:** Reddit and CISA's advisory feed refuse the request, Anthropic's blog has no feed at the tested address, the Databricks blog often takes over 30 seconds, The Decoder and The Register are closed by their `robots.txt`, and Microsoft's MSRC list has thousands of entries.

## Fixed choices

| Area | Choice |
|---|---|
| Services | Python with FastAPI, `uv`, `pytest`, `ruff` |
| Web | React with TypeScript, built with Vite, plain CSS. New packages: Base UI, Lucide, Simple Icons, Devicon and the typeface |
| Data and job queue | PostgreSQL. No second system for the queue |
| Known tools | One file, `tools.yaml`, with about 90 tools: names, other spellings, words that must not match, a group and a logo |
| Local run | `docker compose up --build`, nothing else needed |
| Deployment | One Helm chart and Terraform for AWS. The database runs in the cluster |

## Rules for other people's content

- Keep only the headline, the link, the date, the source and a snippet of at most 200 characters without formatting. Never the article, never a picture.
- Every story names its source and links to it.
- Read a feed or a status page only where the site's `robots.txt` allows it. Two known exceptions, which the owner kept on 31 December 2026: Azure Blog and Lobsters.
- Read a feed at most every 30 minutes, and use what the server says about unchanged content.
- Test data in the repo is made up, or holds headlines and links only.

## No public link

Step 7 built a public copy of the pages on GitHub Pages. On 31 December 2026 the owner had it removed: if a public address is needed later, the owner hosts the app.

## Left out on purpose

Login, comments, AI summaries, email, Reddit, pictures from articles, a service mesh, Argo CD as a deployment tool, a monitoring stack, more than one environment. Don't prepare for them either. Later: the security test on AWS. Maybe later: push messages, a check of your own dependency files, videos.

## Done means

- [ ] At least 12 headlines on a screen where version 1 shows 4
- [ ] "Unknown" at most once per story
- [ ] Every security story about your tools names the fixed version, or says that none is known
- [ ] At least 90 of 100 fresh headlines get the right tools, with about 90 tools on the list
- [ ] The list is ready in under 1 second with 1,000 stories, and keys react in under 100 ms
- [ ] Everything works with the keyboard alone, contrast meets WCAG AA in light and dark, and the pages fit a phone 390 pixels wide
- [ ] One test with a screen reader
- [ ] The news is fresh within 5 minutes after Docker starts or the laptop wakes up
- [ ] The refresh button brings new stories without reloading the page, and an open page shows them within 2 minutes
- [ ] Hostile headlines do nothing: not in the browser, not in Obsidian
- [ ] The page loads nothing from other websites
- [ ] No open Dependabot alert, and no secret in the files, the history or the run logs
- [ ] The tests of the services still pass, and the Playwright tests pass on the new pages

## Steps

Each step is one session, one branch and one pull request. The app works after every step, so the work can stop at any point. A step starts when the pull requests before it are merged.

| Step | Work | What you have at the end |
|---|---|---|
| 0 | Small security fixes for version 1, this brief and `CLAUDE.md` | Version 1 is up to date, and the rules for 2.0 are written down |
| 1 | Two design skills (`frontend-design` by Anthropic, `web-design-guidelines` by Vercel, copied from their own repos only). Three clickable designs of Today with real headlines | The design is chosen: `docs/design/today.html` |
| 2 | The new look with the data of version 1: Today, rows, story panel, light and dark, phone. Refresh button, a page that updates by itself, fresh news after sleep mode | The new app on your laptop |
| 3 | My stack: about 90 tools in groups with logos, ready-made sets, a link that carries your choice | Your tools chosen in a minute |
| 4 | The new websites, the rules against noise, the Community page. Attack test with hostile posts | Hacker News and more news with less rubbish |
| 5 | Versions and Status | What to upgrade and what is down |
| 6 | Fixed versions, ticket text, saved, later, search, `Ctrl+K`, keys, week view, a page per tool with its news, versions and incidents. Test of the export with hostile headlines | The page says what to do |
| 7 | Attack test of the whole app. The app can be installed. A public link was built here and removed again (31 December 2026) | An app that was attacked and fixed |
| 8 | Check of keyboard, screen reader, contrast and speed. New pictures, README and project pages | Version 2.0 is finished |

## Version 2.1

The owner approved the plan on 31 December 2026.

| Question | Decision |
|---|---|
| Colors | "Blue dial", in dark and light |
| Name | It stays Stack Radar |
| Name at the top left | A click opens Today |
| App icon | Blue, same drawing |
| Several versions per tool | Yes, each with its own support date, patch reminder and radar dot. The news is still not filtered by version |
| More websites | The 12 suggested ones, as far as they pass a check. Ten passed; the Databricks Blog and The Decoder are left out |
| Feeds that `robots.txt` closes | The Register goes, The Decoder is not added. Azure Blog and Lobsters stay as a known exception |

**Versions:** on My stack the chosen versions stand under the tool, each with a button to remove it, and a list with an "Add" button adds another one. The button is there because a closed list changes with the arrow keys, which would add every version on the way. Versions, the tool page, the week and the radar show each version by itself. Versions stay in the browser and out of the link.

Each step is one session, one branch and one pull request, as in 2.0.

| Step | Work | What you have at the end |
|---|---|---|
| 1 | The new look: colors, icon, the name opens Today, two small repairs on the radar | Blue dial |
| 2 | The feeds: ten in, The Register out | 73 feeds, no dead one |
| 3 | Several versions per tool | Each version with its own dates, patches and dot |
| 4 | Last check, pictures and texts | 2.1 is finished |

## Open questions

1. Which ready-made set of tools should be the default: AWS and Kubernetes, or Azure and Databricks? Answered: none is chosen in advance.
2. Should there be a public link? Answered on 31 December 2026: no.
