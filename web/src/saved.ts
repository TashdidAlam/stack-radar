// What stays in the browser (rules 30 and 34). Nothing here is ever sent.
import type { Story, Urgency } from './api'

export interface Mark {
  urgency: Urgency
  cves: string[]
}
export interface Saved {
  /** Tool ID to version; '' if no version is chosen. */
  tools: Record<string, string>
  /** Story ID to what the story was when it was marked as done. */
  done: Record<string, Mark>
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
  const { tools, done } = isRecord(raw) ? raw : ({} as Record<string, unknown>)
  return {
    tools: Object.fromEntries(
      Object.entries(isRecord(tools) ? tools : {}).filter((e): e is [string, string] => typeof e[1] === 'string'),
    ),
    done: Object.fromEntries(
      Object.entries(isRecord(done) ? done : {}).filter((e): e is [string, Mark] => {
        const mark = e[1]
        return isRecord(mark) && LEVELS.includes(mark.urgency as Urgency) && Array.isArray(mark.cves)
      }),
    ),
  }
}

let refused = false
let memory: Saved = { tools: {}, done: {} }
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
