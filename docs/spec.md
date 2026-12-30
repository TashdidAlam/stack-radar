# Spec

The rules of the portal, then the acceptance criteria per step. The owner's decisions are in `brief.md`. The endpoints are in `api.yaml`. All times are UTC inside the system; the web app shows the reader's local time.

## Words

- **Item**: one entry of one news feed. **Story**: one or more items about the same thing, shown as one card. **Post**: one entry of Hacker News or Lobsters. It is never an item.
- **Incident**: one problem or planned work on the status page of a provider. **Notice**: a headline that says something is switched off. Neither is a story.
- **Time of an item**: the date in the feed. If there is none, it can't be read, or it is more than 1 hour in the future, it is the time we first saw the item, and the card says "date unknown, first seen ...".
- **Time of a story**: the time of its newest item.

## Rules

### Items

1. An item is identified by its source and its feed ID. Without a feed ID, the link counts, without `utm_` parameters and without the part after `#`.
2. The same item again changes nothing. If its headline, snippet, link, feed date or CVE numbers changed (a correction), the item is updated in place, and its tools, CVEs and story are worked out again. There is never a second copy. The time we first saw it stays.
3. Headline and snippet are plain text: formatting, control characters and invisible characters are removed. A headline has at most 300 characters, a snippet at most 200, the "…" included.
4. An item without a headline or without an `http` or `https` link is skipped. The rest of the feed is used.
5. Items older than 14 days are not taken from a feed. Stories older than 14 days are not shown. Stored items stay, so an old item without a date can't come back as new.

5a. So that one feed can't grow the database without end, one item takes at most 2,000 CVE numbers and one read of a feed at most 5,000: those in the headline and snippet first, then the newest.

### Topics

6. An item has the topic of its feed: `security`, `ai` or `cloud`. An item with a CVE is also `security`. A story has all topics of its items. CVE numbers are searched in the headline and in the whole text the feed sends for the item, before the snippet is cut. Only the numbers are kept, not the text. The linked page is never read. In a **release post**, a number further down is not taken if its year is earlier than the year three months before the time of the item, because such an old hole is background. That is an item of a feed that is not a security feed, whose headline names a tool followed by a version such as 1.38 or v1.38 (not 1.38.1), and whose headline and kept snippet name no CVE and none of the words flaw, bug, hole, vulnerable or vulnerability, exploit, exploiting or exploitation, attack or attacking, zero-day, hack or hacking, RCE, takeover, malware, backdoor, compromised, advisory, security fix, security update, security release, security patch, in any of their forms.

### When a story affects a tool

7. A story affects a tool if the headline or the kept snippet of one of its items names it. Names and other spellings come from `tools.yaml`. Only whole words count; upper and lower case don't matter, and every kind of dash counts as "-". Every item of the Kubernetes CVE Feed affects Kubernetes too, also when it names only a part of it. In the same way an item of the Ubuntu or Debian security notices affects Ubuntu or Debian, and an item of the release notes of Google Cloud or Databricks affects that one.
8. **A name that is also a normal word** (Go, Rust, React, Helm) is marked in `tools.yaml`. It counts only in three cases: with this exact capital letter and a version number right after it ("Go 1.26"); with this exact capital letter in an item that names a CVE number in its headline or kept snippet; inside a longer spelling from `tools.yaml` ("Go compiler", "Golang"). "React to" and "Go to" are "must not match" phrases (rule 9).
9. Text covered by one of the tool's "must not match" phrases doesn't count. The same name elsewhere in the text still does.
10. The longest name wins: "GitHub Actions" is GitHub Actions, not GitHub as well.
11. The reader's version doesn't filter stories. It is used for support dates only.
12. `tools.yaml` holds about 90 tools: cloud providers and their main services, containers, infrastructure as code, code and pipelines, monitoring, web, network and security products, operating systems, languages, databases, apps and AI. Each tool has a group and, where an open icon set has one, a logo. The IDs never change. When `matcher` starts, it finds the tools of the stored items of the last 14 days again, so a changed file counts for old news too. Stories stay as they are.

### When two items are the same story

13. **Same CVEs:** both name exactly the same set of CVE numbers, and the story is not older than 14 days. In rules 13 and 14 only numbers in the headline or the kept snippet count, because one further down may be background. All numbers count for urgency.
14. **Same headline:** only if rule 13 finds no story. All of these must be true:
    - the items come from different sources, and their times are at most 48 hours apart
    - they don't name different sets of CVEs (one of them may name none)
    - they name the same tools, and the same numbers appear in both headlines
    - without case, punctuation and filler words ("the", "a", "of", "now" ...), and with "bug", "hole" and "vulnerability" counted as "flaw" (the plurals as "flaws"), the headlines share at least 4 words, and these are at least 60% of all different words in both
15. By headline, an item must fit every item already in the story. If several stories fit, it joins the one with the most similar headline. In unclear cases the result can depend on which item came first. In clear cases (all items of a group fit each other and no other group) it can't, also with several copies of `matcher`.
16. Everything else stays apart. Two cards are better than one wrong card.
17. A card shows the headline and snippet of its earliest item, and links to all items, the earliest first.

### Facts about a security hole

| Fact | Source | Shown as | Read again |
|---|---|---|---|
| Attackers use it | CISA | yes, no, unknown | every 6 hours |
| Likelihood | EPSS | chance of an attack in the next 30 days, in percent, or unknown | every day |
| Severity | NVD, else the CVE record | score and word, or unknown | every 7 days; every 6 hours while NVD answers without a score; after 10 minutes if it did not answer |
| Fixed versions | CVE record, else GitHub's advisory | versions with their product and a link, or not known | rule 60 |

18. Severity words by score: critical from 9.0, high from 7.0, medium from 4.0, low from 0.1, none at 0.0. If there are several scores, NVD's own come first, and others count only if NVD has none. Among those left, the newest CVSS version counts. If NVD gave no score at all, the score of the CVE record counts (of the organisation that published the hole first), and the page says so.
19. **A missing fact is "unknown".** This includes: no score yet, a CVE that NVD doesn't know or has rejected, a source that didn't answer. If a source stops answering, the last known value stays.
20. "Attackers use it: no" is only said if the CISA list was read in the last 48 hours. Otherwise it is "unknown". A "yes" stays until a newer list says otherwise.

### Urgency

21. Each CVE gets the first level that fits. A story has the most urgent level of its CVEs.

| Order | Level | When | Label |
|---|---|---|---|
| 1 | `exploited` | CISA lists it | Attackers use this now |
| 2 | `high` | severity 7.0 or more, or likelihood 10% or more | High risk |
| 3 | `unknown` | one of the three facts is unknown, or a security story without a CVE | Urgency unknown |
| 4 | `lower` | all three facts are known, none fits above | Lower risk |
| 5 | `news` | no CVE and not a security story | (no label) |

22. **Today** lists the things to do in three groups. **Now**: stories about the reader's tools at the levels `exploited` and `high`, open problems at their providers (rule 57), and support that has ended or ends today. **This week**: the level `unknown`, and support that ends in 7 days or less. **Later**: the level `lower`, support that ends later but within the 90 days of rule 24, and new patches (rule 58). In a group, security holes come first, by level and then newest first, then open problems, support dates and patches. All of them are shown. Stories of the level `news` are not things to do. The news list is ordered newest first.
23. When a fact changes, the level of the story changes with it, without a new item.

### Support dates

24. The end of support and the newest versions come from the list of all products of endoflife.date, read once a day in one request. The end date is `eolFrom`. The reader picks one version per tool.

| State | When | Shown |
|---|---|---|
| `ended` | the day after the end date, or the source says "ended" without a date | "Support ended", with the date if known |
| `ends_soon` | the end date is today or in the next 90 days | "Support ends in N days", with the date |
| `supported` | later than that, or the source says there is no end date yet | the date, or "no end date announced" |
| `unknown` | no answer yet, or the version is not in the answer | "Support date unknown" |

25. Order: `ended`, `ends_soon`, `unknown`, `supported`; in each the earliest date first.

### Sources

26. `fetcher` runs once at the start and then every hour. With `docker compose` it keeps running and does this itself: it also runs when the page asks for a refresh (rule 38), about a minute after the computer wakes from sleep, and a minute after a run that failed as a whole. On Kubernetes a schedule starts it, it does one run and ends, and nobody listens for a refresh. Two reads of the same feed are at least 30 minutes apart, also after a restart, a failure or a refresh, or if two runs overlap; a feed that is not due is left out of the run. It sends back `ETag` and `Last-Modified`; "not changed" is a success. Release feeds and community sites are read about every 2 hours (rules 46 and 55), status pages every hour, and the list of endoflife.date at most every 30 minutes.
27. A source has failed if it can't be reached, answers with an error, takes over 30 seconds, sends over 10 MB, redirects more than 3 times or to a private network address, can't be read as what it should be, or is a feed without entries. The status pages of AWS, Azure and GitLab list only what is going on, so an empty answer of them is good. The reason is logged and shown. Its old stories and incidents stay, and all other sources go on.
27a. News feeds are read in RSS 2.0, Atom and RSS 1.0 form. A feed whose headlines are only dates, the release notes of Google Cloud, gets its name in front of each headline. Items older than 90 days are deleted when their feed, read again, no longer lists them; posts older than 90 days are deleted at every run.
28. The addresses come from the list in the brief. A deployment can replace them in its configuration, for tests with a local feed server. A request to the portal can't.
29. An item is **pending** from the moment it is stored or corrected until `matcher` is done with it. Missing facts don't keep it pending. An item that `matcher` can't handle is logged with its source and link, stays pending and doesn't block the others. Once its time is more than 14 days ago it no longer counts as pending, because its story would not be shown anyway. A source is `ok` only once its new items are stored. The news is out of date if no feed was read successfully in the last 3 hours, or if an item has been pending for more than 1 hour.

### Reader

30. The chosen tools and versions, what is done, the theme, the row height and the time of the last visit stay in the browser. No request carries them, also not for a logo: the logos are part of the app. The web app loads all stories of the last 14 days in one answer and picks out the reader's own.
31. The topic filter is only on the News page, so it can't hide something urgent. The sentence at the top of Today says no more than we know: a story is linked to the reader's tool (rule 7) and, for `exploited` and `high`, also names such a security hole. It never says that the hole is in that tool.
32. "Nothing affects your tools" is never said alone if a news source failed or was not read yet, an item is pending, the news is out of date, the status of one of the reader's providers is unknown, or the last update of the page failed. The page says which of these it is in the same place, for example "12 new items are still being checked".
33. A story about the reader's tools, a support date that is due, an open problem and a new patch can be marked as **done**, and the mark can be taken back. What is done moves to a closed group "Done" at the end of the list on Today, with the number in it. It doesn't count for the sentence at the top and has no dot on the radar. A done story stays in the news list, marked as done. A done support date comes back when its state changes, such as from `ends_soon` to `ended`. The mark of a patch is dropped when a newer patch is out, the mark of a problem when the status page no longer lists it.
34. A done story comes back by itself if its level is more urgent than when it was marked, or if it names a CVE that it didn't name then. A new article alone doesn't bring it back. A mark is deleted once the story is missing from a successful answer of `/api/stories`.
35. If all stories that affect the reader are done or put off (rule 63), the page says that, not "Nothing affects your tools". Rule 32 holds here too.

### Today page, updates and keys

36. Today also shows the stories that are **new since the last visit**: none of their items was seen before it. A visit ends after a pause of 30 minutes. On the first visit it is the last 24 hours.
37. An open page asks for news every minute while it is visible, and when the reader comes back to it and the last try is at least a minute old. If the reader has scrolled down, new stories wait: the list stays where it is, and a line at the top says how many are new, and how many of them are about their tools.
38. **Refresh** sends `POST /api/refresh`, which only tells `fetcher` to run. It needs the header `X-Stack-Radar: refresh`, which another website can't send, so only the portal's own page can call it. Rule 26 still holds. The page says how many stories are new, or why there are none.
39. The radar has four sectors: security holes, end of support, new versions and outages. A sector whose data is missing says "not checked", so that an empty one never looks calm. The three rings are the groups of rule 22. Each dot stands for one thing to do, has the shape of its level and opens it. The list holds everything the radar shows.
40. Keys: `j` and `k` go to the next and the previous row, `o` opens the original article, the status page of a problem or the release notes of a patch, `e` marks as done, `s` saves, `z` puts off until tomorrow, `/` searches, `r` refreshes, `Esc` closes the story panel; the focus returns to the row if it was in the panel, and else stays where it is. They do nothing while the reader types or holds Ctrl, Alt or the Windows key. Only `Ctrl+K`, or `Cmd+K`, works everywhere (rule 65). Everything a key does, a button and the menu of rule 65 do too.
41. The page follows the light or dark theme of the system until the reader chooses one, and also when the system changes while it is open.

### My stack

42. My stack lists the tools in groups, in a fixed order, each with its logo or its initials. A search field filters by name. The chosen tools stand in one place, where each can be removed, on a phone above the groups.
43. A **ready-made set** adds its tools that are not chosen yet, without versions, and keeps the rest of the choice. The sets are AWS and Kubernetes, Azure and Databricks, Linux servers, Web apps, Windows and Microsoft, and AI. None is chosen in advance.
44. **The link** is the address of the portal, then `#/use/` and the chosen IDs. It holds no versions. What stands behind the `#` is not sent to a server. Opening it changes nothing by itself: the page lists the tools and asks to add them, to replace the choice, or to keep it. Tools that stay keep their version, and unknown IDs are ignored.
45. Adding a set or a link, replacing and removing all can be undone.

### Community posts and noise

46. `fetcher` asks Hacker News for the stories of the last 24 hours with more than 50 points, and reads the public RSS feed of the front page of Lobsters, about every 2 hours (at least 115 minutes apart, so that the hourly runs take every second one). Of a post it keeps the headline, the article link if it is `http` or `https`, and the time, and from Hacker News also the points and the number of comments (the feed of Lobsters has neither). It builds the link to the talk itself, from the post ID. A post with a missing or wrong value is left out; an answer without a usable post is a failed source.
47. A post belongs to a story if both name the same article address, or else if the headlines are as similar as in rules 14 and 15, with the same numbers and at most 48 hours apart. It hangs under that story as a discussion.
48. **A post never raises the urgency, never replaces a headline, and adds no tools and no CVE numbers to a story.** Its text never enters the queue of `matcher` or the facts.
49. The Community page lists posts of the last 14 days, one row per article, newest first. A post of Hacker News shows up from 100 points, one of Lobsters because it was on the front page; either shows up when it names one of the reader's tools. The page says how many posts are hidden. Every post names the website of its link.
50. An item is an **advert** if its headline announces a webinar, an event or a shopping offer, or it or its link says it is sponsored. An item that names a CVE is never one. Adverts are hidden.
51. The reader can **mute** a website. Its items and discussions are hidden, and the choice stays in the browser. A story about one of the reader's tools with a hole that attackers use (rule 21) is shown whole: no advert rule and no mute hides it.
52. News and Today say how many stories are hidden, and why. A row without one of the reader's tools says what kind of news it is. If a mute hides a story about the reader's tools that would be a thing to do, the sentence at the top of Today says so.
53. `matcher` asks NVD first for holes never asked about, and among them for those of items that name few holes, so that one notice with thousands of them doesn't hold up the rest.
54. The panel of a story shows the first 10 security holes, and a button for all of them.

### Releases, status pages and switch-offs

55. The releases of Kubernetes, Terraform, Argo CD, Helm, Grafana and Claude Code are read from the public REST API of GitHub, about every 2 hours (at least 115 minutes apart; GitHub allows 60 requests an hour without a login). Drafts and pre-releases are left out. The headline is built from the tool and the tag, such as "Helm v4.0.0 released"; the text of a release is only searched for CVE numbers and security fixes and is not stored. A release that names one is `security` and says "with security fixes". The link must lead to that release on github.com.
56. The status pages of AWS, Azure, Google Cloud, GitHub, Cloudflare, Claude, OpenAI, HashiCorp and GitLab are read about every hour. An incident is **open**, **planned** or **resolved**; a word we don't know means open. Of an incident the portal keeps its title (at most 300 characters), a short text (at most 200), its link, its state and its times. Resolved ones are kept 14 days, planned work from 14 days back to 14 days ahead, at most 100 per page. A read page replaces what was stored of it. An incident is never a story and never raises the urgency of one.
57. A provider is "Open problem" if it has an open incident with news in the last 7 days, "Older problem still open" if all its open ones are older, "No open problem" only if its page was read successfully in the last 3 hours, and else "Unknown". The Status page shows the reader's providers first, with open incidents, planned work of the next 14 days and what was fixed in the last 3 days; of the others it shows the open ones. More than 3 planned and fixed entries of one provider are folded. An open incident with recent news at a provider of one of the reader's tools is a thing to do. On a phone the Status page opens from Today.
58. The Versions page shows for each chosen version its support (rules 24 and 25), its newest patch with date and release notes, and the newest version of the tool. A newest patch that came out in the last 14 days is a thing to do, if the version is still supported and the patch is not the first release. The portal does not know which patch the reader runs, and says so.
59. "Switched off soon" on the Versions page lists headlines of Azure Updates and the Databricks release notes that say something is retired, deprecated or no longer supported, with the date they name. A date more than 30 days past is left out, a notice without a date is listed for 90 days. It shows the reader's tools first, and all on request.

### Fixed versions

60. The CVE record of every hole is read from cve.org as soon as the hole is known, at most one a second (thousands of known holes take about two hours the first time): again after 7 days, after 12 hours while it names no fixed version, and after 6 hours while it is not published. A version is **fixed** only if the record says so clearly: the hole ends before it (`lessThan`, "< 2.0"), or the version is marked as not affected from there on. `lessThanOrEqual` is the **last version with the hole**, not a fix. A commit, `*`, `5.x` or words are not a version. If the record names no fixed version, GitHub's advisory for the CVE number is asked: once a day, one every 90 seconds, and after a refusal not for 30 minutes.
61. For each hole the story panel shows the fixed versions with their product and a link to the record or the advisory, or **not known**. It says when the fix is named only for some versions or products, and when the record was rejected. It never says that the reader is affected, or safe: the portal doesn't know which version runs.

### What to do

62. **Copy ticket text** copies the facts of a security story as plain text: headline, whether it is about the reader's tools, for each hole its level, severity, use by attackers and fixed versions, and the links. Only `http` and `https` links. No backticks, and nothing that loads a picture or runs HTML where it is pasted.
63. **Save** keeps any story; the News page lists the saved ones, at most 500, with headline and link also after their 14 days. **Later** hides a thing to do until the next day; it waits in a closed group "Hidden until tomorrow" on Today, and comes back at once if rule 34 would bring back a done story. A thing is done or put off, never both. Done, Save and Later can be taken back and stay in the browser (rule 30).
64. The News page has a **search**: all words typed must be in the headline, the snippet, a source name, a CVE number or a tool name of a story. It searches only what the page has loaded.
65. **`Ctrl+K`** opens a menu that finds actions, tools and stories, also with letters left out in the name of a tool or an action. A button in the header opens it too, so it works without a keyboard. It also takes back the last change that could be undone, after its note at the bottom is gone; the note stays while the pointer or the focus is on it.
66. Every tool has a **page** (`#/tool/<id>`): its release lines with support and newest patch (rules 24 and 58, older ones without support folded), open problems of providers that run it, and its news of the last 14 days. The tool can be added to or removed from the reader's tools there.
67. The **week** page (`#/week`) lists the last 7 days: security holes about the reader's tools with their fixed versions and whether they are done, other news about their tools, open problems, new patches, and the saved stories. Without tools it lists the holes that attackers use and the saved stories. **Copy as Markdown** copies it, and shows what it copies. Text from outside is escaped and loses its backticks, so a notes app shows it as text and runs nothing; the only links are `http` and `https` ones.

### The public link

The public link is a second way to run the portal: static files on GitHub Pages, without a server. What is published is what the owner's rules below allow, and nothing runs until the owner switches it on.

68. A workflow (`publish.yml`) starts every 3 hours, and by hand, only on `main` and only if the repository variable `PUBLIC_LINK` is `on`. It starts PostgreSQL, puts back the data of the run before, runs `fetcher` and `matcher` once and writes one file, `data.json`. The data is carried over in the Actions cache; without it the run starts from nothing. It has two jobs. The first reads the websites and may only read the repository. The second builds the pages and publishes them; it runs nothing that read a website, and of the first job it takes only `data.json`, after a check of its form and size.
69. `data.json` holds headlines, names of websites, dates, links, discussions and the facts about holes, tools and providers. It holds **no text from an article** and no note of a status page: snippets and notes are empty. The run ends with an error, and publishes nothing, if the file holds anything of a website that is not on the list of rule 70. What is stored of a website that left the list is deleted at the next run.
70. The public run reads **only websites whose terms allow their headlines and links there, or say nothing against it** (read on 31 December 2026): 27 of the 64 news feeds, the status pages of GitHub and Google Cloud, both community sites, and CISA, NVD, the CVE records, EPSS, GitHub's advisories and endoflife.date. The list is `PUBLIC` in `services/common/config.py`. Before a website is added to it, its terms and its `robots.txt` are read. Left out, and the page names them:
    - **The terms don't allow it:** AWS (Security Bulletins, What's New, News Blog, status), Microsoft (Security Blog, Azure Updates, Azure Blog, Azure DevOps Blog, Azure status), Unit 42, OpenAI (news and status), Claude status, Hugging Face, MIT Technology Review, Import AI, GitHub Blog and Changelog, HashiCorp (news and status), Docker, Grafana blog, Cloudflare (blog and status), Databricks release notes, Ubuntu security notices, Wiz and GitLab (blog and status). Some of these are a strict reading of general terms.
    - **The terms could not be read:** BleepingComputer, SecurityWeek, Dark Reading, The Hacker News, The Register, Ars Technica, WIRED, BBC Technology, Phoronix, The Verge, Stack Overflow Blog, The New Stack, InfoQ and Latent Space.
    - **Not clear:** The Record, whose owner's terms may apply.

    Both websites that announce switch-offs are left out, so the public page shows none.
71. The public page is a build of the same web app (`VITE_PUBLIC=1`) that reads `data.json` and calls no API. GitHub Pages sends none of the headers of our web server, so the content rules and `no-referrer` stand in the page itself, and inside a page of another site it shows only a link to itself. Its foot names the licences and credits, and says that it uses the NVD API without being endorsed by it.
72. On the public page an old file never passes for a fresh one. The news is out of date 6 hours after the last read. A provider with no open problem is "Unknown" 4 hours after its page was read. A hole is not "Lower risk", and not "not on the list of CISA", once the CISA list is older than 48 hours. A provider whose status page is not read is "Not read here", never fine. **Refresh** only loads the newest `data.json`.
73. The app can be **installed** on a phone or a computer: it has a manifest and icons. It does not work without a connection.

## Acceptance criteria

`R1` to `R6` are the points in "What a reader can do", `D1` to `D7` the lines in "Done means", in the order of the brief.

### Step 2: Screens

Version 2.0 step 2 replaced the screens of version 1. The design is `docs/design/today.html`.

- **2-1** The pages follow the design file. Its font is served by the portal itself, and no page asks another site for anything.
- **2-2** Today shows the things to do by rule 22 beside the radar, and below them what is new (rule 36). The other pages are News, Versions and My stack. (R1, R3)
- **2-3** All five levels of rule 21 are shown and can be told apart in a greyscale picture. "Unknown" can't be mistaken for "Lower risk". (D5)
- **2-4** A story opens in a panel over the radar, on a phone from the bottom. It shows severity, likelihood, "attackers use it", its sources with links, and the time. (R4, R5)
- **2-5** The Versions page shows all four states of rule 24. (R6)
- **2-6** These states are shown: no tools chosen, nothing affects you, a source failed, a source not read yet, items still being checked, news out of date, loading, an error.
- **2-7** Everything can be reached and used with the keyboard, with a visible focus. Controls and rows have a name and a role for a screen reader. Text has a contrast of at least 4.5:1 in light and dark. At 375 px, 390 px and 1280 px nothing is cut off, the page doesn't scroll sideways and no two labels on the radar overlap. With reduced motion set, nothing moves.
- **2-8** Colours, font sizes and spacing are CSS variables at the top of `web/src/style.css`. The pages show only real data.
- **2-9** Refresh, the self-updating page and a run after sleep mode work by rules 26, 37 and 38.

### Step 3 of 2.0: My stack

- **3-1** About 90 tools in groups with logos (rules 12 and 42). The portal loads no logo from anywhere else.
- **3-2** Rules 43 to 45 hold.
- **3-3** At least 90 of 100 fresh headlines get the right tools (test as in 4-3).
- **3-4** Keyboard, names for a screen reader, contrast and 390 px hold as in 2-7, in light and dark.

### Step 3a: Backend

- **3a-1** On a fresh clone, `docker compose up --build` starts the database, `fetcher`, `matcher` and `api` without another command or file. `/api/stories`, asked from inside the `api` container, holds real stories at most 5 minutes after the containers run. (D1)
- **3a-2** The answers of `api` match `docs/api.yaml` for every endpoint, the error answers included. A test compares them.
- **3a-3** `POST`, `PUT`, `PATCH` and `DELETE` on every path get 405 or 404 and change nothing. The one exception is `POST /api/refresh` with its header, which only sends a signal; without the header it gets 403. The database user of `api` can't write.
- **3a-4** The same feed read twice leaves the number of items and stories unchanged.
- **3a-5** A corrected headline: the story shows the new headline and the new tools, there is still one item, and its first-seen time is unchanged.
- **3a-6** An item without a date, with a broken date, and one dated tomorrow each appear once with `published_at: null`. A second read doesn't make them newer.
- **3a-7** Tools are found by rules 7 to 10. Tests include: "Go to market faster" gives none, "Go 1.26 is out" gives Go, "Attackers react to Docker flaw" gives Docker only, "GitHub Actions adds caching" gives GitHub Actions only, "JavaScript news" doesn't give Java, "Critical flaw in React" gives none, "Critical flaw in React, CVE-2026-0001" gives React, "Attackers React to Docker flaw CVE-2026-0001" gives Docker only. A CVE number after character 200 of the feed text is found and sets the urgency, the stored snippet still ends at 200, and two items that share only such a number stay two stories.
- **3a-8** Grouping follows rules 13 to 17. Tests include: the same CVE from two sites gives one story; {CVE A} and {CVE A, CVE B} give two; similar headlines from two sites in 48 hours give one; the same after 49 hours give two; "Kubernetes 1.34 released" and "Kubernetes 1.35 released" give two; two similar headlines of one site give two. (R5)
- **3a-9** Each row of the urgency table has a test, also with one fact missing at a time. A CVE without a score is never `lower`. NVD's own 9.8 (CVSS 3.1) next to a vendor's 6.9 (CVSS 4.0) gives 9.8, critical. (R4, D5)
- **3a-10** With CISA, EPSS and NVD all off, stories still arrive and their facts are unknown. When the sources are back, the facts appear without a new item.
- **3a-11** A CVE that is added to the CISA list later moves its story to `exploited` at the next read of the list.
- **3a-12** NVD is not asked again for a CVE before the time in the facts table. If it refuses because of too many requests, the CVE is asked again later and stays unknown until then.
- **3a-13** A local feed server gives in turn: no answer, a 500 error, an endless answer, an 11 MB answer, HTML instead of a feed, an empty feed, XML entities, a redirect to a private address. Each time the source is `failed` with the right reason in `/api/sources`, and the items of a healthy source still arrive.
- **3a-14** Rule 26 holds: the log of the local feed server shows no two reads of a feed within 30 minutes, also after a restart of `fetcher`, and the second read carries `ETag` or `Last-Modified`.
- **3a-15** Only headline, link, dates, source, feed ID, the snippet and data worked out from them are stored. The one exception is the CVE numbers found in the whole feed text (rule 6): the numbers are stored, the text is not. No snippet is longer than 200 characters or holds formatting. No picture is stored.
- **3a-16** Three copies of `matcher` with a queue of 1,000 made-up items, one copy killed: every item is stored once and none is left in the queue. The items form clear groups (rule 15), some by CVE and some by headline, with a story count that is known beforehand. Items of one group stand next to each other in the queue, so several copies work on them at the same time. The story count and the members of each story are exactly as expected.
- **3a-17** Support states follow rule 24. Tests include 0, 90 and 91 days left, one day after the end, `true`, `false`, and no answer. (R6)
- **3a-18** `tools.yaml` holds the tools of rule 12. A mistake in the file (a double ID, a missing name) stops the start with a message that names the entry.
- **3a-19** Every service logs to the terminal and runs as a non-root user. `/health` gives 503 while the database is off, and 200 again after it is back, without a restart of `api`. The database port is not open on the laptop.
- **3a-20** `ruff check`, `ruff format --check` and `pytest` pass. The tests don't call a live site.
- **3a-21** With `matcher` stopped and new items stored, `/api/sources` gives their number and the age of the oldest. After 1 hour (the test may set the clock) `out_of_date` is true although the feeds are read. When `matcher` is back, the number goes to 0. With one item that always fails, all others are matched, the log names the item, and `pending_items` is 1. Once the item is older than 14 days, `pending_items` is 0, `oldest_pending_since` is null and `out_of_date` is false.
- **3a-22** `fetcher` has a mode that does one run and ends: exit code 0 also if a source failed, not 0 if the database is off. A second run right after it, or two at once, read no feed twice.
- **3a-23** `/api/stories` gives one consistent state: while items join stories during repeated requests, no answer lacks a story or holds one twice. With 10,000 stories the answer is complete and takes at most 5 seconds.

### Step 3b: Web

- **3b-1** The news list can be filtered by security, AI and cloud. A click on a headline opens the original site in a new tab. (R1)
- **3b-2** Tools can be chosen and removed, with a version where the tool has versions. The choice is there after a reload, and a change shows in a second open tab. (R2)
- **3b-3** While choosing tools and reading all pages, no request holds a tool ID, a tool name, a version or a done mark in its address, headers or body. A test checks all requests. (R2)
- **3b-4** Today holds exactly the things to do for the chosen tools, grouped and ordered by rule 22. With 60 stories of the level `news` and 3 urgent ones, the list of things to do holds the 3. The news list shows 50 stories, and a button shows 50 more. With 10,000 stories the page still reacts to a click within 1 second. (R3, D2)
- **3b-5** A story with a CVE shows severity, likelihood in percent, and if attackers use it. Every missing value reads "unknown". (R4, D5)
- **3b-6** One card per story, with every source by name and a link to each article. (R5)
- **3b-7** The Versions page lists the chosen versions by rules 24 and 25. `ended` and `ends_soon` also show on Today. A tool with versions but none chosen asks for one. (R6)
- **3b-8** `<script>`, `<img onerror>` and `&lt;b&gt;` in a headline or snippet are shown as text, and nothing runs. A link that is not `http` or `https` can't be clicked. The page sends a content security policy that forbids inline scripts and scripts from other sites. (D6)
- **3b-9** The time of the last update is always visible. Rule 32 holds, with one test each for: a failed source, a source not read yet, pending items (`matcher` stopped), news out of date, and `/api/sources` not answering. In none of them "Nothing affects your tools" stands alone.
- **3b-10** The states of 2-6 all appear. If the API fails, the page shows an error with a button to try again, and doesn't show an empty list as "no news".
- **3b-11** An open page loads the news again by rule 37. On the first load and on every reload, `/api/stories` is asked only after `/api/sources` has answered or failed. A test holds back the answer of `/api/sources` and checks this for both.
- **3b-12** A saved tool that no longer exists is ignored, and the page still works. If the browser refuses to store, the choice works until the tab closes and the page says so.
- **3b-13** Every screen has its own address. The back button and a reload stay on the right screen. A story that is gone shows "This story is no longer available".
- **3b-14** The look follows `docs/design/today.html`, and 2-7 holds for the real pages.
- **3b-15** The container serves the built files as a non-root user and passes `/api/` to the `api` service. Type check, tests and the production build pass.
- **3b-16** Once 3a is merged, this step adds `web` to `docker-compose.yml`. Port 8080 of `web` is the only port open on the laptop.
- **3b-17** Rules 33 to 35 hold, also after a reload. Tests include: a done `exploited` story no longer sets the sentence at the top; a done story that goes from `unknown` to `high` comes back, and one that goes from `high` to `lower` doesn't; a new CVE brings it back, a new article alone doesn't; all stories done while a source failed names the failed source. (R3)

### Step 4: Break it

- **4-1** `docker compose up --build` on a fresh clone starts all services, the web app included. The portal opens at `http://localhost:8080` with real news at most 5 minutes after the containers run. (D1)
- **4-2** Browser tests cover: choose tools, see them first in the right order, mark a story as done, filter, open a story, support dates, reload. They run with one command against the local feed server. (R1 to R6, D2)
- **4-3** Headline test: 100 real headlines, labelled by hand before the matching runs (last renewed in step 3 of 2.0). At least 50 name a tool from `tools.yaml`. Only the headline is given to the matching. At least 90 get exactly the right set of tools. Every miss is listed. The file holds headlines, links and labels only. (D3)
- **4-4** 10,000 different made-up items, at least 2,000 of them sent twice, three copies of `matcher`, one killed on the way. A count in the database shows 10,000 items, each once, each with one story, and an empty queue. The items form clear groups as in 3a-16, and the story count is the expected one. (D4)
- **4-5** With each fact source off in turn, no page shows a CVE as harmless or "Lower risk" because of it. (D5)
- **4-6** The attack report covers the six attacks in `.claude/agents/security.md`, each with input and result. No script from a feed runs in the browser, and no service stops for good. (D6)
- **4-7** Every bug that was found is fixed and has a test that failed before the fix, or is in the list for the owner.

### Step 5: Platform

- **5-1** `helm lint` passes. One `helm install` starts the whole portal, the database included. Scheduled runs of `fetcher` never overlap each other. Only the first run after the install (5-9) may overlap a scheduled one, and then no feed is read twice (3a-22). The number of `matcher` copies is a setting.
- **5-2** On every pull request these run: tests, secret scan, chart check, Terraform `fmt`, `validate` and a scanner. A red one shows on the pull request.
- **5-3** A pull request job installs the chart on a throwaway kind cluster with the local feed server, and is green only if stories arrive in `/api/stories`. It needs no AWS.
- **5-4** In that cluster, only `fetcher` and `matcher` reach the internet, and only the services that need it reach the database. The job tests one forbidden connection of each kind. All containers run as non-root.
- **5-5** The demo workflow starts only by hand, behind the environment `aws`. It logs in with OIDC; no AWS key is stored. The hours it stays open, 1 to 8, are an input.
- **5-6** The destroy part runs also after a failure or a cancel. A second workflow only destroys. Both end red if a resource with the tag `project = stack-radar` is left, apart from what `infra/setup` made. The shared GitHub login is never touched. (D7)
- **5-7** Every AWS resource that can have a tag carries `project = stack-radar`. There is no NAT gateway, and there are two small nodes.
- **5-8** All actions are pinned to a full commit SHA. The report names what could not be tested without AWS, and the cost per hour.
- **5-9** The first `fetcher` run starts right after `helm install`, without waiting for the schedule. The job of 5-3 sees stories at most 5 minutes after the install.
- **5-10** The portal on EKS has no public address and there is no load balancer. A script on the owner's laptop gives the owner's own AWS login access to the namespace `radar` only, and opens a tunnel to the portal on localhost. It never prints the account number or an ARN.

### Step 6: Demo day

- **6-1** The demo workflow brings the portal up on EKS. Real news appears. The GitHub runner runs the main path of the browser tests of 4-2 through `kubectl port-forward`, and they pass. The owner opens the portal in the browser through the tunnel of 5-10. (D7)
- **6-2** The test of 4-4 passes on EKS with the same numbers. Its output is in the workflow log. (D4, D7)
- **6-3** After the destroy part, the list of resources with the tag is empty, apart from what `infra/setup` made, and the run is green. The shared GitHub login is never touched. The owner sees no cluster, disk or network of the demo in the AWS console, and the access of 5-10 is gone with the cluster. (D7)
- **6-4** The README says what the portal does, how to start it with one command, and how the demo went, with pictures of the running portal. A picture shows no picture from a news site.
- **6-5** Every line of "Done means" is ticked in the brief by the owner, or the README says what is missing.

### Step 4 of 2.0: new websites, noise, Community

- **4a-1** 60 news feeds and 2 community sites are read; one that fails doesn't stop the others. (rules 26 to 27a)
- **4a-2** Rules 46 to 54 hold.
- **4a-3** Attack test with hostile posts: script, event attributes, `javascript:` and `data:` links, control and invisible characters, huge and missing values, deeply nested JSON and answers over 10 MB run nothing, link nowhere and change no story. (rules 46 and 48)
- **4a-4** At least 90 of 100 fresh headlines get the right tools (test as in 4-3).
- **4a-5** Keyboard, names for a screen reader, contrast and 390 px hold as in 2-7, in light and dark, with the Community page.
- **4a-6** A database of version 1 or step 3 gets the new tables at the start, without losing data.

### Step 5 of 2.0: Versions and Status

- **5a-1** Rules 55 to 59 hold.
- **5a-2** Attack test with hostile status pages, release answers, notices and version data: script, event attributes, `javascript:` and `data:` links, XML entities, control and invisible characters, huge, missing and wrongly typed values and deeply nested JSON run nothing, link nowhere and change no story.
- **5a-3** A status page that fails keeps its stored incidents and never reads "No open problem".
- **5a-4** Keyboard, names for a screen reader, contrast and 390 px hold as in 2-7, in light and dark, with the Versions and Status pages.
- **5a-5** A database of step 4 gets the new tables at the start, without losing data.

### Step 6 of 2.0: the page says what to do

- **6a-1** Rules 60 to 67 hold.
- **6a-2** Attack test with hostile CVE records and advisories: script, `javascript:` links, control and invisible characters, huge, missing and wrongly typed values and deeply nested JSON run nothing, link nowhere and never claim a fix.
- **6a-3** Attack test of the Markdown export with hostile headlines: the copied text makes no code, no HTML, no picture, no heading and no link of its own.
- **6a-4** Every security story about the reader's tools names the fixed version of each hole, or says that it is not known.
- **6a-5** Keyboard, names for a screen reader, contrast and 390 px hold as in 2-7, in light and dark, with the new pages and the menu.
- **6a-6** A database of step 5 gets the new table at the start, without losing data.

### Step 7 of 2.0: attack test and the public link

- **7a-1** Rules 5a and 68 to 73 hold.
- **7a-2** Attack test of the whole app: hostile feeds, discussions, CVE records, status pages, releases, links, API requests, choices stored in the browser, the Markdown export and the workflows. Nothing runs, links nowhere else, hangs a service or lets the job that reads the websites publish.
- **7a-3** A status entry with 400,000 spaces is read in under 5 seconds, and stored choices of any form break no page.
- **7a-4** Keyboard, names for a screen reader, contrast and 390 px hold as in 2-7 on the public page, in light and dark, with real data.

### Step 8 of 2.0: the last check

- **8a-1** With real data, keyboard, contrast (text, light and dark) and 390 px hold as in 2-7: no control with the focus lies wholly behind the bar of pages, and `Esc` uncovers what the story panel covers without moving the focus.
- **8a-2** With 1,000 stories a load of the list typically takes under 1 second on the owner's laptop (the middle value of several loads), and keys react in under 100 ms. The `api` runs two worker processes for this.
- **8a-3** On a screen of 1160 × 955 pixels News shows at least 12 headlines: the search box and the filters share a row.

## Questions for the owner

Until there is an answer, the default holds.

1. **Versions and security holes.** Should a story be hidden if the reader's version is not affected? Default: no. The story shows for every version, because the data is often late or incomplete, and a wrong "not affected" is worse than one card too many.
2. **Who can open the demo on EKS?** Answered: only someone with access to the owner's AWS account, through a tunnel (5-10). There is no public address, as the account can't create load balancers.
3. **Ars Technica.** Its feed also has science, games and film. Default: all of it appears under "cloud", as the brief says.
4. **The tools in rule 12.** Answered: Azure Kubernetes Service, Argo CD and Databricks were added.
5. **Same CVE or same set of CVEs?** Answered: exactly the same set, as in rule 13, so a roundup of many holes doesn't pull separate stories into one card. `.claude/agents/backend.md` says the same.
