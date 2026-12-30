// What stays in the browser (rules 30 and 34). Nothing here is ever sent.
import type { Provider, Story, Tool, Urgency } from './api'

export interface Mark {
  urgency: Urgency
  cves: string[]
}
export interface Saved {
  /** Tool ID to version; '' if no version is chosen. */
  tools: Record<string, string>
  /** Story ID to what the story was when it was marked as done. */
  done: Record<string, Mark>
  /** "tool:version", "new:..." or "out:..." to what it was when it was marked as done. */
  due: Record<string, string>
  /** Source IDs of the websites the reader doesn't want to see. */
  muted: string[]
}

/** From most to least urgent. */
export const LEVELS: Urgency[] = ['exploited', 'high', 'unknown', 'lower', 'news']

const KEY = 'stack-radar'

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/** Takes only what has the right form. */
function parse(text: string | null): Saved {
  let raw: unknown
  try {
    raw = JSON.parse(text ?? '{}')
  } catch {
    raw = {}
  }
  const { tools, done, due, muted } = isRecord(raw) ? raw : ({} as Record<string, unknown>)
  const texts = (x: unknown) =>
    Object.fromEntries(Object.entries(isRecord(x) ? x : {}).filter((e): e is [string, string] => typeof e[1] === 'string'))
  return {
    tools: texts(tools),
    due: texts(due),
    muted: Array.isArray(muted) ? muted.filter((id): id is string => typeof id === 'string') : [],
    done: Object.fromEntries(
      Object.entries(isRecord(done) ? done : {}).filter((e): e is [string, Mark] => {
        const mark = e[1]
        return isRecord(mark) && LEVELS.includes(mark.urgency as Urgency) && Array.isArray(mark.cves)
      }),
    ),
  }
}

let refused = false
let memory: Saved = { tools: {}, done: {}, due: {}, muted: [] }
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

/** Run after each good answer of /api/stories: drops marks of stories that are gone or came back. */
export function prune(saved: Saved, stories: Story[]): Saved {
  const byId = new Map(stories.map(s => [s.id, s]))
  const marks = Object.entries(saved.done)
  const kept = marks.filter(([id, mark]) => {
    const story = byId.get(id)
    return story && isDone(story, mark)
  })
  return kept.length === marks.length ? saved : { ...saved, done: Object.fromEntries(kept) }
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
