// Order and words. Levels, times and support states come from the API.
import type { Failure, Item, Provider, Source, Status, Story, Support, Tool, ToolVersion } from './api'
import { LEVELS } from './saved'

export const level = (x: { urgency: Story['urgency'] }) => LEVELS.indexOf(x.urgency)
export const LABELS = ['Attackers use this now', 'High risk', 'Urgency unknown', 'Lower risk', '']
export const TOPICS = { all: 'All', security: 'Security', ai: 'AI', cloud: 'Cloud' }
export type Filter = keyof typeof TOPICS
/** Why a story that is not about the reader's tools is here. */
export const kindOf = (s: Story) => (s.topics[0] === 'ai' ? 'AI news' : `${TOPICS[s.topics[0]]} news`)

export const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
export const list = (a: string[]) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1])
export const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

// Made once: a formatter per card is too slow for thousands of stories.
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' })
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

/** A day such as "2027-01-18", shown as that day in every time zone. */
export const date = (day: string) => DATE.format(new Date(day + 'T00:00'))
export const clock = (t: string) => CLOCK.format(new Date(t))
export const dayName = (t: string) => {
  const midnight = (d: Date) => d.setHours(0, 0, 0, 0)
  const back = Math.round((midnight(new Date()) - midnight(new Date(t))) / 864e5)
  return ['today', 'yesterday'][back] ?? DAY.format(new Date(t))
}
export const when = (t: string) => `${dayName(t)} at ${clock(t)}`

export const itemTime = (i: Item, short = false) =>
  i.published_at
    ? short ? clock(i.published_at) : cap(when(i.published_at))
    : `Date unknown, first seen ${short ? clock(i.first_seen_at) : when(i.first_seen_at)}`
export const storyTime = (s: Story, short = false) => {
  const latest = Date.parse(s.latest_at)
  const newest = s.items.find(i => Date.parse(i.published_at ?? i.first_seen_at) === latest)
  return itemTime(newest ?? s.items[s.items.length - 1], short)
}

/** Rounded down, so that 9.96% doesn't look like the 10% of "High risk". */
export const percent = (p: number) => (p < 0.01 ? 'under 1%' : Math.floor(p * 1000 + 1e-6) / 10 + '%')

const FAILURES: Record<Failure, string> = {
  unreachable: 'could not be reached',
  http_error: 'answered with an error',
  timeout: 'took too long to answer',
  too_large: 'sent too much data',
  too_many_redirects: 'redirected too often',
  blocked_address: 'led to an address that is not allowed',
  unreadable: "sent something that can't be read",
  empty: 'sent an empty list',
}
const lastRead = (s: Source) => (s.last_success_at ? `last read ${when(s.last_success_at)}` : 'never read')
export const failure = (s: Source) => (s.failure ? FAILURES[s.failure] : 'failed')
export const trouble = (s: Source) =>
  s.state === 'waiting' ? `${s.name} was not read yet` : `${s.name} ${failure(s)}, ${lastRead(s)}`
export const sourceWord = (s: Source) =>
  s.state === 'ok' ? (s.last_success_at ? `read ${when(s.last_success_at)}` : 'read')
  : s.state === 'waiting' ? 'not read yet'
  : `${failure(s)}, ${lastRead(s)}`

// Support dates (rules 24 and 25)

export interface SupportRow extends ToolVersion {
  id: string
  name: string
}
const SUPPORT: Support[] = ['ended', 'ends_soon', 'unknown', 'supported']
/** A chosen version that the answer doesn't have. */
const NOT_KNOWN = {
  support: 'unknown' as const, support_ends_on: null, days_left: null, released: null, latest: null, latest_date: null, latest_url: null,
}

export function supportRows(chosen: Map<string, string>, tools: Map<string, Tool>): SupportRow[] {
  const rows: SupportRow[] = []
  for (const [id, version] of chosen) {
    const tool = tools.get(id)!
    // Without a chosen version there is only something to show if the versions could not be read.
    if (!tool.has_versions || (!version && tool.versions.length)) continue
    const found = tool.versions.find(v => v.version === version)
    rows.push({ id, name: tool.name, ...(found ?? { ...NOT_KNOWN, version }) })
  }
  return rows.sort(
    (a, b) =>
      SUPPORT.indexOf(a.support) - SUPPORT.indexOf(b.support) ||
      (a.support_ends_on ?? '9999').localeCompare(b.support_ends_on ?? '9999'),
  )
}
export const isDue = (r: SupportRow) => r.support === 'ended' || r.support === 'ends_soon'
export const supportClass = (s: Support) => 'l' + (SUPPORT.indexOf(s) + 1)
export const supportLabel = (r: SupportRow) =>
  r.support === 'ends_soon'
    ? r.days_left === null ? 'Support ends soon'
      : r.days_left === 0 ? 'Support ends today'
      : `Support ends in ${count(r.days_left, 'day')}`
    : { ended: 'Support ended', unknown: 'Support date unknown', supported: 'Supported' }[r.support]
export const supportDate = (r: SupportRow) => {
  if (r.support === 'unknown') return 'no date from endoflife.date for this version'
  if (r.support_ends_on) {
    return { ended: 'last day was ', ends_soon: 'last day is ', supported: 'until ' }[r.support] + date(r.support_ends_on)
  }
  return r.support === 'supported' ? 'no end date announced' : 'date unknown'
}

// Status pages and new patches (rules 57 and 58)

/** The providers that run one of the reader's tools. */
export const mineProviders = (providers: Provider[], chosen: Map<string, string>) =>
  providers.filter(p => p.tools.some(t => chosen.has(t)))
/** An open problem with news in the last 7 days: something that may hit the reader now. */
export const current = (p: Provider) => p.incidents.filter(i => i.state === 'open' && !i.stale)

/** What is not known about the providers of the reader's tools. Empty if all of them were checked. */
export function statusGaps(providers: Provider[] | null, chosen: Map<string, string>): string[] {
  if (!chosen.size) return []
  if (!providers) return ['The status pages of your providers could not be loaded.']
  const mine = mineProviders(providers, chosen).filter(p => p.state === 'unknown')
  const unknown = mine.filter(p => !p.left_out).map(p => p.name)
  const out = mine.filter(p => p.left_out).map(p => p.name)
  return [
    ...(unknown.length ? [`The status of ${list(unknown)} is unknown: the status page could not be read.`] : []),
    ...(out.length ? [`This public page does not read the status of ${list(out)}.`] : []),
  ]
}

/** A patch is new this long. */
const NEW_DAYS = 14
export interface Patch {
  tool: Tool
  version: ToolVersion
}
/** The newest patches of the reader's versions that came out lately. */
export function newPatches(chosen: Map<string, string>, tools: Map<string, Tool>, now = Date.now()): Patch[] {
  const patches: Patch[] = []
  for (const [id, chosenVersion] of chosen) {
    const tool = tools.get(id)
    const version = tool?.versions.find(v => v.version === chosenVersion)
    // After the end of support there is nothing to update to. The first release of a line is no patch.
    if (!tool || !version?.latest || !version.latest_date || version.support === 'ended' || version.latest_date === version.released) continue
    const age = now - Date.parse(version.latest_date + 'T00:00')
    if (age >= -864e5 && age <= NEW_DAYS * 864e5) patches.push({ tool, version })
  }
  return patches
}

// What was not checked (rule 32). An empty list means that everything was.

export function gaps(status: Status | null): string[] {
  if (!status) return ["We can't tell how fresh the news is, because the status could not be loaded."]
  const feeds = status.sources.filter(s => s.kind === 'news')
  const out: string[] = []
  const failed = feeds.filter(s => s.state === 'failed')
  const waiting = feeds.filter(s => s.state === 'waiting')
  const never = status.out_of_date && !status.last_update_at
  // The server decides what is out of date. The clock of the browser can be wrong, so no "hours ago" here.
  if (never) out.push('No news source was read yet.')
  else if (status.out_of_date) {
    out.push(
      `The news is out of date. The last update was ${when(status.last_update_at!)}.` +
        (status.oldest_pending_since ? ` New items have been waiting since ${when(status.oldest_pending_since)}.` : ''),
    )
  }
  if (failed.length === 1) out.push(trouble(failed[0]) + '.')
  if (failed.length > 1) {
    out.push(`${failed.length} of ${count(feeds.length, 'news source')} could not be read: ${list(failed.map(s => s.name))}.`)
  }
  if (waiting.length && !never) {
    out.push(`${list(waiting.map(s => s.name))} ${waiting.length === 1 ? 'was' : 'were'} not read yet.`)
  }
  if (status.pending_items) {
    out.push(`${count(status.pending_items, 'new item')} ${status.pending_items === 1 ? 'is' : 'are'} still being checked.`)
  }
  return out
}

// Short forms for the rows and the top bar

const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const LONG = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
export const shortDay = (day: string) => SHORT.format(new Date(day.length === 10 ? day + 'T00:00' : day))
export const today = () => LONG.format(new Date()).replace(',', '')
/** The time of a story in a row: the clock for today, else the day. */
export const rowTime = (s: Story) => (dayName(s.latest_at) === 'today' ? clock(s.latest_at) : shortDay(s.latest_at))

export function readAt(status: Status): string {
  if (!status.last_update_at) return 'Not read yet'
  const minutes = Math.floor((Date.now() - Date.parse(status.last_update_at)) / 60_000)
  const ago = minutes < 1 ? 'just now' : minutes < 60 ? `${count(minutes, 'minute')} ago` : when(status.last_update_at)
  return `${status.out_of_date ? 'Out of date. ' : ''}Read ${ago}`
}
