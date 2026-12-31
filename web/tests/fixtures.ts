// Made-up answers in the form of docs/api.yaml, and a stand-in for the API in the browser.
import { readFileSync } from 'node:fs'
import { test as base, expect, type BrowserContext, type Page, type Request } from '@playwright/test'
import type { Cve, Item, Notice, Post, Provider, Source, Status, Story, Tool, ToolVersion, Urgency } from '../src/api'

export { expect }

export const ago = (hours: number) => new Date(Date.now() - hours * 36e5).toISOString()

export const item = (headline: string, extra: Partial<Item> = {}): Item => ({
  source_id: 'harbour-wire',
  source_name: 'Harbour Wire',
  headline,
  url: `https://news.example/${encodeURIComponent(headline.slice(0, 40))}`,
  snippet: '',
  published_at: ago(1),
  first_seen_at: ago(1),
  advert: false,
  ...extra,
})

export const cve = (n: number, urgency: Cve['urgency'], extra: Partial<Cve> = {}): Cve => {
  const known = {
    exploited: { exploited: 'yes', exploited_since: '2026-12-25', severity: 'critical', cvss_score: 9.8, attack_probability: 0.94 },
    high: { exploited: 'no', exploited_since: null, severity: 'high', cvss_score: 8.8, attack_probability: 0.14 },
    unknown: { exploited: 'unknown', exploited_since: null, severity: 'unknown', cvss_score: null, attack_probability: null },
    lower: { exploited: 'no', exploited_since: null, severity: 'medium', cvss_score: 4.3, attack_probability: 0.0996 },
  }[urgency] as Omit<Cve, 'id' | 'url' | 'urgency' | 'cvss_from' | 'fix'>
  const id = `CVE-2026-${90000 + n}`
  const fix = { read: true, rejected: false, source: 'record' as const, url: `https://cve.example/${id}`, products: [], more: false }
  const cvss_from = known.cvss_score === null ? null : 'nvd'
  return { id, url: `https://nvd.example/${id}`, urgency, cvss_from, fix, ...known, ...extra }
}

let serial = 0
export const uuid = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`

/** `hours` is the age of the story. */
export function story(
  headline: string,
  urgency: Urgency,
  tools: string[] = [],
  extra: Partial<Story> & { hours?: number } = {},
): Story {
  const { hours = 1, ...rest } = extra
  const items = rest.items ?? [item(headline, { published_at: ago(hours), first_seen_at: ago(hours) })]
  return {
    id: uuid(),
    topics: urgency === 'news' ? ['cloud'] : ['security'],
    latest_at: items[items.length - 1].published_at ?? items[items.length - 1].first_seen_at,
    urgency,
    tools,
    cves: urgency === 'news' ? [] : [cve(serial, urgency)],
    discussions: [],
    ...rest,
    items,
  }
}

export const version = (
  v: string, support: ToolVersion['support'], ends: string | null, days: number | null, extra: Partial<ToolVersion> = {},
): ToolVersion => ({
  version: v, support, support_ends_on: ends, days_left: days,
  released: null, latest: null, latest_date: null, latest_url: null, ...extra,
})

const tool = (id: string, name: string, group: string, logo: string | null, versions?: ToolVersion[]): Tool => ({
  id,
  name,
  group,
  logo,
  has_versions: versions !== undefined,
  versions: versions ?? [],
  support_checked_at: versions?.length ? ago(3) : null,
})

export const TOOLS: Tool[] = [
  tool('github-actions', 'GitHub Actions', 'cicd', 'githubactions'),
  tool('kubernetes', 'Kubernetes', 'containers', 'kubernetes', [
    version('1.35', 'supported', '2028-02-19', 420),
    version('1.32', 'ends_soon', '2027-01-18', 23),
  ]),
  tool('mongodb', 'MongoDB', 'data', 'mongodb', []),
  tool('nginx', 'NGINX', 'network', 'nginx', [version('1.30', 'supported', null, null)]),
  tool('nodejs', 'Node.js', 'languages', 'nodedotjs', [version('26', 'supported', '2029-04-24', 850), version('20', 'ended', '2026-04-30', -240)]),
  tool('postgresql', 'PostgreSQL', 'data', 'postgresql', [version('17', 'supported', '2029-11-10', 1050), version('13', 'ends_soon', '2026-12-26', 0)]),
  tool('redis', 'Redis', 'data', 'redis', [version('8', 'unknown', null, null)]),
]

export const source = (name: string, extra: Partial<Source> = {}): Source => ({
  id: name.toLowerCase().replace(/ /g, '-'),
  name,
  kind: 'news',
  topic: 'security',
  state: 'ok',
  failure: null,
  last_success_at: ago(0.2),
  last_attempt_at: ago(0.2),
  ...extra,
})

export const status = (extra: Partial<Status> = {}): Status => ({
  last_update_at: ago(0.2),
  pending_items: 0,
  oldest_pending_since: null,
  out_of_date: false,
  sources: [source('Harbour Wire'), source('Patch Ledger'), source('CISA', { kind: 'facts', topic: null })],
  ...extra,
})

export interface Answers {
  /** A number is an error status. */
  status: Status | number
  stories: Story[] | number
  tools: Tool[] | number
  refresh?: number | { due: number }
  posts?: Post[] | number
  providers?: Provider[] | number
  notices?: Notice[] | number
}

/** The policy of the web server, so that every test of the preview server runs under it. */
export const CSP = /Content-Security-Policy "([^"]+)"/.exec(readFileSync(new URL('../nginx.conf', import.meta.url), 'utf8'))![1]

export interface Api {
  answers: Answers
  /** Every request of the pages, in order. */
  requests: Request[]
  /** Errors of the pages; must be empty at the end. */
  errors: string[]
  /** Holds back /api/sources until the returned function is called. */
  holdSources: () => () => void
}

async function serve(context: BrowserContext): Promise<Api> {
  let held: Promise<void> | undefined
  const api: Api = {
    answers: { status: status(), stories: [], tools: TOOLS },
    requests: [],
    errors: [],
    holdSources() {
      let release!: () => void
      held = new Promise(done => (release = done))
      return () => {
        held = undefined
        release()
      }
    },
  }
  context.on('request', request => api.requests.push(request))
  await context.route('**/*', async route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/api/refresh') {
      const answer = api.answers.refresh ?? { due: 0 }
      await (typeof answer === 'number'
        ? route.fulfill({ status: answer, json: { error: { code: 'unavailable', message: 'Not now.' } } })
        : route.fulfill({ status: 202, json: { at: new Date().toISOString(), ...answer } }))
    } else if (pathname.startsWith('/api/')) {
      if (pathname === '/api/sources') await held
      const keys = {
        '/api/sources': 'status', '/api/stories': 'stories', '/api/tools': 'tools', '/api/community': 'posts',
        '/api/incidents': 'providers', '/api/notices': 'notices',
      } as const
      const key = keys[pathname as keyof typeof keys]
      const answer = key === 'posts' || key === 'providers' || key === 'notices' ? (api.answers[key] ?? []) : key ? api.answers[key] : 404
      if (typeof answer === 'number') {
        await route.fulfill({ status: answer, json: { error: { code: 'unavailable', message: 'Not now.' } } })
      } else {
        await route.fulfill({ json: key === 'status' ? answer : { [key]: answer } })
      }
    } else if (!process.env.BASE_URL && route.request().resourceType() === 'document' && pathname === '/') {
      // The preview server sends no policy. A container sends its own, which is left as it is.
      const response = await route.fetch()
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': CSP } })
    } else {
      await route.continue()
    }
  })
  return api
}

/** `api` answers for all pages of the test. A test also fails on any error of the page. */
export const test = base.extend<{ api: Api }>({
  api: [
    async ({ context }, use) => {
      const api = await serve(context)
      context.on('weberror', error => api.errors.push(String(error.error())))
      context.on('console', message => {
        if (/Content Security Policy/i.test(message.text())) api.errors.push(message.text())
      })
      await use(api)
      expect(api.errors).toEqual([])
    },
    { auto: true },
  ],
})

/** Saves a choice before the first load, as if made earlier. */
export const choose = (context: BrowserContext, tools: Record<string, string>) =>
  context.addInitScript(tools => {
    // A new tab is blank at first and has no storage.
    if (location.protocol === 'about:') return
    if (!localStorage.getItem('stack-radar')) localStorage.setItem('stack-radar', JSON.stringify({ tools, done: {}, due: {} }))
  }, tools)

/** On My stack: chooses a version in the list of a tool and adds it. */
export async function addVersion(page: Page, tool: string, version: string) {
  await page.getByLabel(`Version of ${tool}`).selectOption(version)
  await page.getByRole('button', { name: `Add to ${tool}`, exact: true }).click()
}

/** The button on My stack that removes one version of a tool. */
export const versionOf = (page: Page, tool: string, version: string) =>
  page.getByRole('button', { name: `Remove version ${version} of ${tool}`, exact: true })
