// What stays in the browser (rules 30 and 34). Nothing here is ever sent.
import type { Provider, Story, Tool, Urgency } from './api'

export interface Mark {
  urgency: Urgency
  cves: string[]
}
/** Put off until the next day. `mark` is that of a done mark: more urgent brings it back. */
export interface Put {
  until: string
  mark: Mark | string
}
/** A saved story, as much of it as is needed after its 14 days. */
export interface Kept {
  headline: string
  url: string
  source: string
  at: string
  tools: string[]
}
export interface Saved {
  /** Tool ID to its versions, see versionsOf(); '' if no version is chosen. */
  tools: Record<string, string>
  /** Story ID to what the story was when it was marked as done. */
  done: Record<string, Mark>
  /** "tool:version", "new:..." or "out:..." to what it was when it was marked as done. */
  due: Record<string, string>
  /** Source IDs of the websites the reader doesn't want to see. */
  muted: string[]
  /** Story ID or the key of another thing to do, to when it comes back. */
  later: Record<string, Put>
  /** Story ID to what is kept of a saved story. */
  kept: Record<string, Kept>
}
export const MAX_KEPT = 500
export const MAX_VERSIONS = 50

/**
 * The versions in the saved text of a tool, which has a space between them: "1.33 1.35". One text
 * per tool, so that a tab that still runs 2.0 keeps the tool. Doubles and overlong words are not taken.
 */
export const versionsOf = (text = ''): string[] =>
  [...new Set(text.split(/\s+/).filter(v => v && v.length <= 40))].slice(0, MAX_VERSIONS)

/** From most to least urgent. */
export const LEVELS: Urgency[] = ['exploited', 'high', 'unknown', 'lower', 'news']

const KEY = 'stack-radar'

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isMark = (x: unknown): x is Mark => isRecord(x) && LEVELS.includes(x.urgency as Urgency) && Array.isArray(x.cves)
const only = <T,>(x: unknown, is: (value: unknown) => boolean) =>
  Object.fromEntries(Object.entries(isRecord(x) ? x : {}).filter(e => is(e[1]))) as Record<string, T>
const isPut = (x: unknown) => isRecord(x) && typeof x.until === 'string' && (typeof x.mark === 'string' || isMark(x.mark))
/** A time as keep() writes it. Any other makes the date in the list of saved stories fail. */
const isTime = (x: unknown) => typeof x === 'string' && /^\d{4}-\d\d-\d\dT/.test(x) && !Number.isNaN(Date.parse(x))
const isKept = (x: unknown) =>
  isRecord(x) && [x.headline, x.url, x.source].every(v => typeof v === 'string') && isTime(x.at) &&
  Array.isArray(x.tools) && x.tools.every(v => typeof v === 'string')

/** Takes only what has the right form. */
function parse(text: string | null): Saved {
  let raw: unknown
  try {
    raw = JSON.parse(text ?? '{}')
  } catch {
    raw = {}
  }
  const { tools, done, due, muted, later, kept } = isRecord(raw) ? raw : ({} as Record<string, unknown>)
  const isText = (x: unknown) => typeof x === 'string'
  return {
    tools: only(tools, isText),
    due: only(due, isText),
    muted: Array.isArray(muted) ? muted.filter((id): id is string => typeof id === 'string') : [],
    done: only(done, isMark),
    later: only(later, isPut),
    kept: only(kept, isKept),
  }
}

let refused = false
let memory: Saved = parse(null)
try {
  memory = parse(localStorage.getItem(KEY))
  localStorage.setItem(`${KEY}-test`, '')
  localStorage.removeItem(`${KEY}-test`)
} catch {
  refused = true
}

export const canSave = () => !refused

export function read(): Saved {
  if (!refused) {
    try {
      memory = parse(localStorage.getItem(KEY))
    } catch {
      refused = true
    }
  }
  return memory
}

/** Changes the newest saved state, so that two tabs don't undo each other. */
export function change(edit: (saved: Saved) => Saved): Saved {
  const before = read()
  memory = edit(before)
  if (!refused && memory !== before) {
    try {
      localStorage.setItem(KEY, JSON.stringify(memory))
    } catch {
      refused = true
    }
  }
  return memory
}

/** Calls `update` when another tab has saved something. */
export function watch(update: () => void): () => void {
  const listener = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) update()
  }
  addEventListener('storage', listener)
  return () => removeEventListener('storage', listener)
}

export const markOf = (story: Story): Mark => ({ urgency: story.urgency, cves: story.cves.map(c => c.id) })

/** Done, unless the story is now more urgent or names a new CVE. */
export const isDone = (story: Story, mark: Mark | undefined): boolean =>
  !!mark &&
  LEVELS.indexOf(story.urgency) >= LEVELS.indexOf(mark.urgency) &&
  story.cves.every(c => mark.cves.includes(c.id))

/** The day in this browser, such as "2026-12-31". */
export const day = (at = new Date()) => at.toLocaleDateString('en-CA')
export function tomorrow(now = new Date()): string {
  const next = new Date(now)
  next.setDate(next.getDate() + 1)
  return day(next)
}

/** Put off, and neither is it tomorrow nor has the story become more urgent. */
export const isPutOff = (story: Story, put: Put | undefined): boolean =>
  !!put && day() < put.until && typeof put.mark === 'object' && isDone(story, put.mark)
/** The same for a support date, a patch or a problem. */
export const isEntryPutOff = (stamp: string, put: Put | undefined): boolean => !!put && day() < put.until && put.mark === stamp

/** The saved stories with one more. The oldest go if there are too many. */
export function keep(kept: Record<string, Kept>, story: Story, at = new Date().toISOString()): Record<string, Kept> {
  const first = story.items[0]
  const next = { headline: first.headline, url: first.url, source: first.source_name, at, tools: story.tools }
  const all = Object.entries({ ...kept, [story.id]: next })
  return Object.fromEntries(all.sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, MAX_KEPT))
}

/** Run after each good answer of /api/stories: drops marks of stories that are gone or came back. */
export function prune(saved: Saved, stories: Story[]): Saved {
  const byId = new Map(stories.map(s => [s.id, s]))
  const marks = Object.entries(saved.done)
  const done = marks.filter(([id, mark]) => {
    const story = byId.get(id)
    return story && isDone(story, mark)
  })
  const puts = Object.entries(saved.later)
  const later = puts.filter(([key, put]) => {
    // Other keys have a colon: what they stand for is not in this answer.
    if (key.includes(':')) return day() < put.until
    const story = byId.get(key)
    return story && isPutOff(story, put)
  })
  if (done.length === marks.length && later.length === puts.length) return saved
  return { ...saved, done: Object.fromEntries(done), later: Object.fromEntries(later) }
}

/** Drops marks of patches that are no longer the newest and of problems that are gone. */
export function pruneDue(saved: Saved, tools: Tool[], providers: Provider[] | null): Saved {
  const live = new Set([
    ...tools.flatMap(t => t.versions.map(v => `new:${t.id}:${v.version}:${v.latest}`)),
    ...(providers ?? []).flatMap(p => p.incidents.map(i => `out:${p.id}:${i.id}`)),
  ])
  const gone = (key: string) =>
    (key.startsWith('new:') && tools.some(t => t.versions.length) && !live.has(key)) ||
    (key.startsWith('out:') && providers !== null && !live.has(key))
  const kept = Object.entries(saved.due).filter(([key]) => !gone(key))
  return kept.length === Object.keys(saved.due).length ? saved : { ...saved, due: Object.fromEntries(kept) }
}

// The look, and when the reader was here last. Both are only for this browser.

export interface Look {
  /** Not set: the page follows the system. */
  theme?: 'light' | 'dark'
  dense?: boolean
}

const stored = (key: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}
const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // The browser refuses. The page says so for the choice of tools.
  }
}

export function readLook(): Look {
  const { theme, dense } = stored(`${KEY}-look`)
  return { theme: theme === 'light' || theme === 'dark' ? theme : undefined, dense: dense === true }
}
export const writeLook = (look: Look) => store(`${KEY}-look`, look)

/** A pause this long ends a visit. */
const PAUSE = 30 * 60_000
const DAY = 24 * 3600_000

/** Since when a story counts as new. Call it at every load: it also notes that the reader is here. */
export function visit(now = Date.now()): { since: number; first: boolean } {
  const { seen, since, first } = stored(`${KEY}-visit`)
  const last = typeof seen === 'number' ? seen : undefined
  const result =
    last === undefined ? { since: now - DAY, first: true }
    : now - last > PAUSE || typeof since !== 'number' ? { since: last, first: false }
    : { since, first: first === true }
  store(`${KEY}-visit`, { ...result, seen: now })
  return result
}
