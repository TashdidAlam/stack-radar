// The answers of docs/api.yaml, as far as the app reads them.
import { PUBLIC, loadPublic, type LeftOut } from './publicPage'

export type Topic = 'security' | 'ai' | 'cloud'
export type Urgency = 'exploited' | 'high' | 'unknown' | 'lower' | 'news'
export type Support = 'ended' | 'ends_soon' | 'supported' | 'unknown'
export type Failure =
  | 'unreachable' | 'http_error' | 'timeout' | 'too_large'
  | 'too_many_redirects' | 'blocked_address' | 'unreadable' | 'empty'

export interface Item {
  source_id: string
  source_name: string
  headline: string
  url: string
  snippet: string
  published_at: string | null
  first_seen_at: string
  /** An advert, webinar or sponsored post. */
  advert: boolean
}
/** A talk about a story at a community site. It never changes the story. */
export interface Discussion {
  source_id: string
  source_name: string
  url: string
  points: number | null
  comments: number | null
}
export interface Post {
  id: string
  headline: string
  url: string
  story_id: string | null
  posted_at: string
  points: number | null
  popular: boolean
  tools: string[]
  discussions: Discussion[]
}
/** One affected product of a CVE record or an advisory. */
export interface Product {
  name: string
  /** Versions that have the fix, one for each branch. */
  fixed: string[]
  /** Last versions known to have the hole, where no fix is named. */
  last_affected: string[]
  /** For some affected versions no fix is named. */
  partial: boolean
}
/** The fixed versions, with where they come from (rules 60 and 61). */
export interface Fix {
  /** False until the CVE record was read, or while it is not published. */
  read: boolean
  rejected: boolean
  source: 'record' | 'advisory' | null
  url: string | null
  products: Product[]
  more: boolean
}
export interface Cve {
  id: string
  url: string
  urgency: Exclude<Urgency, 'news'>
  exploited: 'yes' | 'no' | 'unknown'
  exploited_since: string | null
  severity: 'critical' | 'high' | 'medium' | 'low' | 'none' | 'unknown'
  cvss_score: number | null
  /** Who gave the score. */
  cvss_from: 'nvd' | 'record' | null
  attack_probability: number | null
  fix: Fix
}
export interface Story {
  id: string
  topics: Topic[]
  latest_at: string
  urgency: Urgency
  tools: string[]
  cves: Cve[]
  discussions: Discussion[]
  items: Item[]
}
export interface ToolVersion {
  version: string
  support: Support
  support_ends_on: string | null
  days_left: number | null
  /** When the release line came out. */
  released: string | null
  /** The newest patch of the line, its day and its release notes. */
  latest: string | null
  latest_date: string | null
  latest_url: string | null
}
export interface Tool {
  id: string
  name: string
  group: string
  logo: string | null
  has_versions: boolean
  versions: ToolVersion[]
  support_checked_at: string | null
}
export interface Source {
  id: string
  name: string
  kind: 'news' | 'community' | 'status' | 'facts'
  topic: Topic | null
  state: 'ok' | 'failed' | 'waiting'
  failure: Failure | null
  last_success_at: string | null
  last_attempt_at: string | null
}
export interface Status {
  last_update_at: string | null
  pending_items: number
  oldest_pending_since: string | null
  out_of_date: boolean
  sources: Source[]
}
export interface Incident {
  id: string
  title: string
  url: string
  note: string
  state: 'open' | 'planned' | 'resolved'
  started_at: string | null
  updated_at: string
  /** Open, but without news for more than 7 days. */
  stale: boolean
}
/** One status page. "ok" is only said of a page that was just read. */
export interface Provider {
  id: string
  name: string
  page: string | null
  tools: string[]
  state: 'incident' | 'ok' | 'unknown'
  checked_at: string | null
  current: boolean
  incidents: Incident[]
  /** Only on the public page: this status page is not read there. */
  left_out?: boolean
}
/** A headline that says something is switched off. */
export interface Notice {
  source_id: string
  source_name: string
  headline: string
  url: string
  ends_on: string | null
  days_left: number | null
  published_at: string | null
  tools: string[]
}
export interface Data {
  /** Null if /api/sources did not answer. */
  status: Status | null
  stories: Story[]
  tools: Tool[]
  /** Null if /api/community did not answer. */
  posts: Post[] | null
  /** Null if /api/incidents did not answer. */
  providers: Provider[] | null
  /** Null if /api/notices did not answer. */
  notices: Notice[] | null
  /** Only on the public page: what it doesn't read. */
  leftOut?: LeftOut
}

/** Fails on anything but a good answer, so that an error never looks like an empty list. */
async function get<T>(path: string, list: keyof T): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`${path}: ${response.status}`)
  const body = (await response.json()) as T
  if (!Array.isArray(body?.[list])) throw new Error(`${path}: not the expected answer`)
  return body
}

export const loadStatus = () => get<Status>('/api/sources', 'sources')

/** Asks the fetcher to read the feeds now. `due` is how many are read; the others were read just before. */
export async function askRefresh(): Promise<{ at: string; due: number }> {
  // Only a page of the portal itself can send this header.
  const response = await fetch('/api/refresh', {
    method: 'POST', headers: { 'X-Stack-Radar': 'refresh' }, signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`/api/refresh: ${response.status}`)
  return response.json()
}

/** `answered` gets the status even if the rest fails. */
export async function load(answered: (status: Status) => void): Promise<Data> {
  if (PUBLIC) return loadPublic()
  // /api/stories is asked only after /api/sources has answered or failed (docs/api.yaml).
  const status = await get<Status>('/api/sources', 'sources').catch(() => null)
  const [{ stories }, { tools }, posts, providers, notices] = await Promise.all([
    get<{ stories: Story[] }>('/api/stories', 'stories'),
    get<{ tools: Tool[] }>('/api/tools', 'tools'),
    // Posts are not news: without them the rest of the page still works.
    get<{ posts: Post[] }>('/api/community', 'posts').then(body => body.posts, () => null),
    // Nor without these two: the page says that they are missing.
    get<{ providers: Provider[] }>('/api/incidents', 'providers').then(body => body.providers, () => null),
    get<{ notices: Notice[] }>('/api/notices', 'notices').then(body => body.notices, () => null),
  ]).catch(error => {
    if (status) answered(status)
    throw error
  })
  return { status, stories, tools, posts, providers, notices }
}
