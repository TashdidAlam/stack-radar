# stack-radar

A news portal for security, AI and cloud news. You tell it which tools you use, and it answers one question first: does any of today's news affect me? It uses no AI model and no paid service. A team of AI agents built it.

## What it does

- Shows the latest news from 20 feeds, filtered by security, AI and cloud. A headline opens the original site.
- You choose your tools from a list of 45, with a version where it matters. The choice stays in your browser.
- Stories about your tools come first, the most urgent on top. You can mark a story as done.
- For a security hole it shows how severe it is, how likely an attack is, and if attackers already use it. What it doesn't know reads "unknown".
- One card per story, with links to all sites that wrote about it.
- Shows which of your versions soon lose support.

These pictures show the portal on Amazon EKS with real news, on 27 December 2026.

The latest news, before any tool is chosen:

![The news page with the latest headlines](docs/pictures/latest-news.jpg)

Choosing tools:

![The list of tools, with Kubernetes, Linux and Windows chosen](docs/pictures/your-tools.jpg)

What affects you:

![Stories about the chosen tools, two high-risk holes on top](docs/pictures/affects-you.jpg)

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

## How it is built

| Part | Job |
|---|---|
| `fetcher` | Reads the feeds every hour, and the support dates once a day |
| `matcher` | Finds tools and CVE numbers, adds the facts from CISA, EPSS and NVD, groups items into stories. Several copies can run |
| `api` | Gives stories, tools and support dates to the pages. It only reads |
| `web` | The pages, in React and TypeScript |
| `db` | PostgreSQL, which is also the job queue |

The services are Python. The known tools and the words that don't count are in [tools.yaml](tools.yaml). Of an article the portal keeps the headline, the link, the date, the source and at most 200 characters, never a picture.

On AWS it is one Helm chart and Terraform: two small nodes, no NAT gateway, and only `fetcher` and `matcher` reach the internet. Every pull request runs the tests, a secret scan, a chart check, a Terraform check and an install on a throwaway cluster.

To run a demo on AWS, see [infra/README.md](infra/README.md). The plan is in [docs/brief.md](docs/brief.md), the team in [.claude/agents](.claude/agents), and the way they work together in [CLAUDE.md](CLAUDE.md).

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
- The owner cancelled the run before its hour was over, to destroy it sooner, so GitHub shows it as cancelled. Its job Destroy was green: all 22 Terraform resources were destroyed and nothing with the tag `project = stack-radar` was left. The owner has not reported a check in the AWS console after this run.

## What it costs

- On a laptop: nothing.
- A demo on EKS: about 0.21 USD an hour in `eu-central-1`. The two clusters lived about 40 and 75 minutes, about 0.40 USD together. That is worked out from the hourly rate, not read from an AWS bill.

## What is missing or does not work

Not fully proven, of the "Done means" list in [the brief](docs/brief.md):

- **A fresh clone with `docker compose up --build`.** While building, a thread ran it with real news ([pull request 4](https://github.com/TashdidAlam/stack-radar/pull/4), [pull request 6](https://github.com/TashdidAlam/stack-radar/pull/6), [review of step 4](docs/reviews/4.md)), but it needed an extra certificate file. No run without extra files is recorded.
- **The same result on EKS.** Only a part ran there: the main browser tests, the 10,000 items and the real news. The test with 100 headlines, the tests with harmful content and the tests with a source of facts switched off did not run on EKS.
- **A green run on EKS.** No run was green as a whole: one ended red, one was cancelled. In both, the job that destroys was green. The owner's check in AWS that nothing is left is reported after the first run only.

What does not work:

- There is no public address and no load balancer. The portal on EKS opens only through the tunnel, with the owner's AWS login.
- Two sites about the same news often stay two cards. The rules are strict: two cards are better than one wrong card.
- A tool is found only by its name in the headline or the short text. "Amazon ECS" doesn't count as AWS. Go, Rust, React and Helm are also normal words, so some of their news is missed.
- Some words fool it: "Sonnet 4-bay" counts as Claude, "Maya codex" as OpenAI.
- The tool test got 92 of 100 real headlines right before any change (the goal is 90). After adding the missed names it got 98, so 98 is not an independent number.
- Your version only changes the support dates. News is shown for every version.
- Every entry of the Kubernetes CVE feed counts as Kubernetes, also one about an add-on.
- After a start, severity comes in slowly, because NVD is asked about one hole every 6.5 seconds. Until then it reads "unknown".
- A CVE that a story names only in passing can make an attack story "Lower risk".
- A post about a new version can lose a warning: if it names an attacked hole from an earlier year only far down, with no warning word, the hole is not taken.
- If `fetcher` is stopped by force in its first run, feeds can read "not read yet" for up to an hour.
- There is no limit on tool names or CVE numbers in one item. A hostile headline with hundreds of tool names alarms most readers and can hide the real headline about the same hole.
- Windows versions show as internal names.
- The browser tests run in Chromium only. No screen reader was tried.

This list is not complete. More is in [the review of step 4](docs/reviews/4.md).
