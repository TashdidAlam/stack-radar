// Order and words. Levels, times and support states come from the API.
import type { Failure, Item, Source, Status, Story, Support, Tool, ToolVersion } from './api'
import { LEVELS } from './saved'

export const level = (x: { urgency: Story['urgency'] }) => LEVELS.indexOf(x.urgency)
export const LABELS = ['Attackers use this now', 'High risk', 'Urgency unknown', 'Lower risk', '']
export const TOPICS = { all: 'All', security: 'Security', ai: 'AI', cloud: 'Cloud' }
export type Filter = keyof typeof TOPICS

export const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
export const list = (a: string[]) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1])
export const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

// Made once: a formatter per card is too slow for thousands of stories.
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' })
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

/** A day such as "2027-01-18", shown as that day in every time zone. */
export const date = (day: string) => DATE.format(new Date(day + 'T00:00'))
const clock = (t: string) => CLOCK.format(new Date(t))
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

export function supportRows(chosen: Map<string, string>, tools: Map<string, Tool>): SupportRow[] {
  const rows: SupportRow[] = []
  for (const [id, version] of chosen) {
    const tool = tools.get(id)!
    // Without a chosen version there is only something to show if the versions could not be read.
    if (!tool.has_versions || (!version && tool.versions.length)) continue
    const found = tool.versions.find(v => v.version === version)
    rows.push({ id, name: tool.name, ...(found ?? { version, support: 'unknown', support_ends_on: null, days_left: null }) })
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

// The sentence at the top of the news

export interface Answer {
  cls: '' | 'l1' | 'l2' | 'l3'
  title: string
  text: string
  /** Show what was not checked inside the answer itself. */
  reasons?: boolean
  choose?: boolean
}

export function answer(input: {
  chosen: Map<string, string>
  tools: Map<string, Tool>
  status: Status | null
  /** Stories about the reader's tools that are not done, most urgent first. */
  open: Story[]
  done: number
}): Answer {
  const { chosen, tools, status, open, done } = input
  const missing = gaps(status).length > 0
  const due = supportRows(chosen, tools).filter(isDue)
  const supportText = list(due.map(r => `${r.name} ${r.version}`))
  const supportLine = due.length ? `Support has ended or ends soon: ${supportText}.` : ''
  const text = (...parts: string[]) => parts.filter(Boolean).join(' ')
  const at = (n: number) => open.filter(s => level(s) === n)
  const names = (stories: Story[]) => {
    const all = [...new Set(stories.flatMap(s => s.tools.filter(t => chosen.has(t))))].map(id => tools.get(id)!.name)
    return all.length > 3 ? `${all.slice(0, 2).join(', ')} and ${all.length - 2} more` : list(all)
  }
  const others = (n: number) =>
    open.length - n ? `${count(open.length - n, 'more story', 'more stories')} about your tools below.` : ''

  if (!chosen.size) {
    return { cls: '', title: 'Choose your tools to see what affects you', text: 'Until then, this page only shows the latest news.', choose: true }
  }
  const [exploited, high, unknown] = [at(0), at(1), at(2)]
  // Rule 31: we only know that a story is linked to the tool, not that the hole is in it.
  if (exploited.length) {
    const one = exploited.length === 1
    return {
      cls: 'l1',
      title: one
        ? `Act today: a story linked to ${names(exploited)} also names a hole that attackers use`
        : `Act today: stories linked to ${names(exploited)} also name holes that attackers use`,
      text: text(
        one
          ? 'Read the story to see if you are affected. The hole may be in another product, or not in your version.'
          : 'Read the stories to see if you are affected. The holes may be in other products, or not in your version.',
        others(exploited.length),
        supportLine,
      ),
    }
  }
  if (high.length) {
    const unsure = high.some(s => s.cves.some(c => c.exploited === 'unknown'))
    const one = high.length === 1
    const attacked = unsure
      ? `It is unknown if attackers already use ${one ? 'it' : 'them'}.`
      : `${one ? 'It is' : 'They are'} not on the list of known attacks of CISA.`
    return {
      cls: 'l2',
      title: one
        ? `Check today: a story linked to ${names(high)} also names a high-risk hole`
        : `Check today: stories linked to ${names(high)} also name high-risk holes`,
      text: text(attacked, others(high.length), supportLine),
    }
  }
  if (unknown.length) {
    return {
      cls: 'l3',
      // Security news without a CVE is of this level too, so no hole is claimed.
      title:
        unknown.length === 1
          ? `Have a look: a story is linked to ${names(unknown)}, and its urgency is unknown`
          : `Have a look: stories are linked to ${names(unknown)}, and their urgency is unknown`,
      text: text("Facts are missing. That doesn't mean it is harmless.", others(unknown.length), supportLine),
    }
  }
  if (open.length) {
    return {
      cls: missing ? 'l3' : '',
      title: missing ? 'Nothing urgent found so far, but not everything was checked' : 'Nothing urgent today',
      text: text(`${count(open.length, 'story', 'stories')} about your tools below.`, supportLine),
    }
  }
  if (done) {
    return {
      cls: missing ? 'l3' : due.length ? 'l2' : '',
      title: missing
        ? 'All stories found for your tools are done, but not everything was checked'
        : 'All stories about your tools are done',
      text: supportLine,
      reasons: missing,
    }
  }
  if (missing) {
    return { cls: 'l3', title: 'Nothing found for your tools so far, but not everything was checked', text: supportLine, reasons: true }
  }
  if (due.length) return { cls: 'l2', title: `No news affects your tools, but check the support of ${supportText}`, text: '' }
  const feeds = status!.sources.filter(s => s.kind === 'news').length
  return {
    cls: '',
    title: 'Nothing affects your tools',
    text: `All ${feeds} news sources were read` + (status!.last_update_at ? `, the last one ${when(status!.last_update_at)}.` : '.'),
  }
}
