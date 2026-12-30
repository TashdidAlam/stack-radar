# stack-radar

A news portal for security, AI and cloud news. You tell it which tools you use, and it answers one question first: does any of today's news affect me? It uses no AI model and no paid service. A team of AI agents built version 1. Version 2.0 was built with Claude, in pull requests that the owner merged. What it has to do is in [docs/brief.md](docs/brief.md) and [docs/spec.md](docs/spec.md).

## What it does

- Shows the latest news from 64 feeds, filtered by security, AI and cloud. A headline opens the original site.
- The Community page shows what people talk about on Hacker News and Lobsters, and each story links to its discussions. A post never changes how urgent a story is.
- Hides adverts and websites you mute, but never a story about your tools whose hole attackers use.
- You choose your tools from a list of 95, in groups with logos or with ready-made sets, and a version where it matters. The choice stays in your browser. A link can carry it to another one.
- The first page, Today, shows what to do now, this week and later, as a list and as a radar. It covers stories about your tools, open problems at your providers, support that ends soon and new patches.
- The page updates itself, has a Refresh button and catches up after the computer wakes from sleep. It has a light and a dark theme and works on a phone.
- Everything works with the keyboard alone, and text meets the WCAG AA contrast in both themes.
- For a security hole it shows how severe it is, how likely an attack is, if attackers already use it, and which version fixes it, from the CVE record or else from GitHub's advisory, with a link. What it doesn't know reads "unknown".
- You can mark a thing as done, save a story, put it off until tomorrow, or copy its facts into a ticket. News has a search, `Ctrl+K` finds any story, tool or action, and every tool has its own page.
- The last 7 days can be copied as Markdown for a notes app. Text from other sites is escaped, so it stays text.
- One card per story, with links to all sites that wrote about it.
- The Versions page shows which of your versions soon lose support, their newest patch and the newest version, and what Azure and Databricks switch off.
- The Status page shows open problems and planned work of AWS, Azure, Google Cloud, GitHub, Cloudflare, Claude, OpenAI, HashiCorp and GitLab, read every hour.

The pictures show version 2.0 on a laptop with real news, on 31 December 2026.

Today, what to do first:

![The Today page: ten things to do now, as a list and as a radar](docs/pictures/today.jpg)

One story, with the version that fixes the hole:

![A security hole of Kubernetes with the fixed versions, the severity and the likelihood of an attack](docs/pictures/story.jpg)

The news:

![The news page with the search, the filters and the latest headlines](docs/pictures/news.jpg)

Your versions:

![The Versions page: support of Kubernetes 1.33 has ended, PostgreSQL 16 is supported](docs/pictures/versions.jpg)

On a phone, dark:

<img src="docs/pictures/phone.jpg" width="390" alt="The Today page on a phone, with the radar and the bar of pages at the bottom">

## Start

You need Docker with Compose and an internet connection. In the folder of this repository:

```
docker compose up --build
```

Then open http://localhost:8080. The news appears after the first run of `fetcher`, which starts at once.

To use another port, for example if Windows blocks 8080, set `WEB_PORT`. The address is then http://localhost:9080.

```
WEB_PORT=9080 docker compose up --build            # Linux, macOS
$env:WEB_PORT=9080; docker compose up --build      # Windows PowerShell
```

Or put the line `WEB_PORT=9080` in a file named `.env` next to `docker-compose.yml`. Git ignores this file.

The containers don't renew themselves. After an update, run `git pull` and then `docker compose up --build -d`. The database keeps its data.

## The public link

A free copy on GitHub Pages that anyone can open. It is off until the owner switches it on.

- A workflow reads the websites every 3 hours and publishes the pages with one file of data. There is no server.
- It reads fewer websites than your own copy: 27 of the 64 news feeds and 2 of the 9 status pages. The others don't allow their headlines there, or their terms could not be read ([rule 70](docs/spec.md)). The page names what it leaves out.
- It shows headline, website, date and link, never text from an article.
- Your choice of tools stays in your browser.
- It can be installed on a phone, from the browser's menu.

To switch it on: in the repository settings, set **Pages** > **Source** to **GitHub Actions**, add the Actions variable `PUBLIC_LINK` with the value `on`, and start the workflow **Public link** once by hand. To switch it off, delete the variable and unpublish the site under **Pages**.

Before switching it on, know that:

- GitHub's terms keep Actions for building, testing and publishing a software project. Whether a run every 3 hours that reads news counts is not certain.
- GitHub may start scheduled runs late or skip them, and stops them after 60 days without a change to the repository. The page then says that its news is out of date.
- All pages under one `github.io` address share what the browser stores, so another of your pages there could read or change the choice of tools.

## How it is built

| Part | Job |
|---|---|
| `fetcher` | Reads the feeds and status pages every hour and when you press Refresh, and the versions and support dates once a day |
| `matcher` | Finds tools and CVE numbers, adds the facts from CISA, EPSS, NVD, the CVE records and GitHub's advisories, groups items into stories. Several copies can run |
| `api` | Gives stories, tools, versions and incidents to the pages. It only reads, and passes a refresh on to `fetcher` |
| `web` | The pages, in React and TypeScript |
| `db` | PostgreSQL, which is also the job queue |

The services are Python. The known tools and the words that don't count are in [tools.yaml](tools.yaml). Of an article the portal keeps the headline, the link, the date, the source and at most 200 characters, never a picture.

On AWS it is one Helm chart and Terraform: two small nodes, no NAT gateway, and only `fetcher` and `matcher` reach the internet. Every pull request runs the tests, a secret scan, a chart check, a Terraform check, a scan of the two images and an install on a throwaway cluster.

To run a demo on AWS, see [infra/README.md](infra/README.md). The team of version 1 is in [.claude/agents](.claude/agents). How a step works today is in [CLAUDE.md](CLAUDE.md).

## How the demo on EKS went

Two runs on 27 December 2026. The browser tests and the 10,000 items use made-up data. The real news is a separate install in the same cluster.

[First run](https://github.com/TashdidAlam/stack-radar/actions/runs/52074554126):

- The cluster, the network rules and the browser tests passed.
- 10,000 items, three copies of `matcher`, one of them killed: 119 s, every item there exactly once, 2,500 stories as expected.
- Real news: 442 stories, all 24 sources worked (20 feeds and 4 sources of facts).
- It ended red, because the AWS account can't create load balancers. All 22 Terraform resources were destroyed and nothing was left. The owner's own check in AWS found nothing either.

[Second run](https://github.com/TashdidAlam/stack-radar/actions/runs/52084737693), with a private tunnel instead of a load balancer:

- Creating and testing was green in 18 minutes, 11 of them for the cluster.
- The 7 browser tests and the 10,000 items (111 s) passed. 442 stories, 24 of 24 sources.
- `bash infra/tunnel.sh` worked at the first try from Git Bash on Windows. The portal was reachable on 127.0.0.1 only.
- The owner cancelled the run before its hour was over, to destroy it sooner, so GitHub shows it as cancelled. Its job Destroy was green: all 22 Terraform resources were destroyed and nothing with the tag `project = stack-radar` was left. The owner then checked AWS with the AWS CLI: nothing of the demo was left, only what `infra/setup` made and the shared GitHub login.

## What it costs

- On a laptop: nothing.
- A demo on EKS: about 0.21 USD an hour in `eu-central-1`. The two clusters lived about 40 and 75 minutes, about 0.40 USD together. That is worked out from the hourly rate, not read from an AWS bill.

## What is missing or does not work

Not fully proven, of the "Done means" list of version 1:

- **The same result on EKS.** Only a part ran there: the main browser tests, the 10,000 items and the real news. The test with 100 headlines, the tests with harmful content and the tests with a source of facts switched off did not run on EKS.
- **A green run on EKS.** No run was green as a whole: one ended red, one was cancelled. In both, the job that destroys was green. After both, the owner's own check in AWS found nothing of the demo left.

What does not work:

- The portal on EKS has no public address and no load balancer. It opens only through the tunnel, with the owner's AWS login.
- The public link reads less than half of the news feeds, and shows no switch-offs.
- Installed on a phone, the app still needs a connection.
- Two sites about the same news often stay two cards. The rules are strict: two cards are better than one wrong card.
- A tool is found only by its name in the headline or the short text. "Amazon ECS" doesn't count as AWS. Go, Rust, React, Helm and Snowflake are also normal words, so some of their news is missed.
- Some words fool it: "Sonnet 4-bay" counts as Claude, "Maya codex" as OpenAI.
- The tool test got 97 of 100 real headlines right with 95 tools, labelled before the matching ran (the goal is 90).
- Your version only changes the support dates. News is shown for every version.
- Every entry of the Kubernetes CVE feed counts as Kubernetes, also one about an add-on.
- After a start, severity comes in slowly, because NVD is asked about one hole every 6.5 seconds. Until then it reads "unknown".
- A CVE that a story names only in passing can make an attack story "Lower risk".
- A post about a new version can lose a warning: if it names an attacked hole from an earlier year only far down, with no warning word, the hole is not taken.
- If `fetcher` is stopped by force in its first run, feeds can read "not read yet" for up to an hour.
- There is no limit on tool names in one item. A hostile headline with hundreds of tool names alarms most readers and can hide the real headline about the same hole.
- Windows versions show as internal names.
- A switch-off is found only if a headline of Azure Updates or the Databricks release notes says so. Other providers are not covered.
- The portal does not know which patch you run, so a new patch is listed even if you have it.
- Status pages are read once an hour. In between, the Status page can be behind.
- The browser tests run in Chromium only.
- One screen reader was tried, NVDA 2026.3 with Chrome: what it says while the focus moves with the keyboard. Reading a page with its own reading keys was not tried.
- With 1,000 stories a load of the list typically takes under a second, but the first one after a start can take longer.
- In the story panel every missing fact of every hole reads "unknown", so one story can show the word several times.
- The rings of the radar and the thin lines between parts have a contrast under 3:1. What the radar shows is also in the list.
- Without a login GitHub answers 60 requests an hour from one address. When they are used up, the release feeds and GitHub's advisories are not read for a while, and the page says so.

This list is not complete. More is in [the review of step 4](docs/reviews/4.md).
