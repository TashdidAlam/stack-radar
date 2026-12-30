// What there is to do: the stories about the reader's tools and the support dates that are due.
import type { Story, Tool } from './api'
import { isDone, type Saved } from './saved'
import { LABELS, isDue, level, list, shortDay, supportDate, supportLabel, supportRows, type SupportRow } from './words'

export const RINGS = ['Now', 'This week', 'Later']
/** The shape of a level. "plan" is what can wait: a lower risk, or a date that is some way off. */
export type Shape = 'exploited' | 'high' | 'unknown' | 'plan'

export interface Todo {
  /** The story ID, or "tool:version" for a support date. */
  key: string
  /** The sector of the radar: 0 security holes, 2 end of support. */
  kind: 0 | 2
  ring: 0 | 1 | 2
  shape: Shape
  tool: string
  title: string
  why: string
  /** The short word at the end of the row. */
  aside: string
  done: boolean
  story?: Story
  support?: SupportRow
}

export const toolNames = (story: Story, tools: Map<string, Tool>, only?: Map<string, string>) =>
  story.tools.flatMap(id => (!only || only.has(id) ? (tools.get(id)?.name ?? []) : []))

/** Attacked and high-risk holes are for today, what nobody knows for this week. */
const RING = [0, 0, 1, 2] as const
const SHAPE: Shape[] = ['exploited', 'high', 'unknown', 'plan']

export function storyTodo(story: Story, tools: Map<string, Tool>, chosen: Map<string, string>, saved: Saved): Todo {
  const n = level(story)
  const names = toolNames(story, tools, chosen)
  return {
    key: story.id,
    kind: 0,
    ring: RING[n] ?? 2,
    shape: SHAPE[n] ?? 'plan',
    tool: names[0] ?? '',
    title: story.items[0].headline,
    why: `You use ${list(names)}${LABELS[n] ? ` · ${LABELS[n]}` : ''}`,
    aside: names[0] ?? '',
    done: isDone(story, saved.done[story.id]),
    story,
  }
}

function supportTodo(row: SupportRow, saved: Saved): Todo {
  const ended = row.support === 'ended'
  const days = row.days_left
  const ring = ended || (days !== null && days <= 0) ? 0 : days !== null && days <= 7 ? 1 : 2
  const key = `${row.id}:${row.version}`
  return {
    key,
    kind: 2,
    ring,
    shape: ring === 2 ? 'plan' : 'high',
    tool: row.name,
    title: ended ? `Move off ${row.name} ${row.version}` : `Plan the step from ${row.name} ${row.version}`,
    why: `${supportLabel(row)}, ${supportDate(row)}`,
    aside: row.support_ends_on ? shortDay(row.support_ends_on) : row.name,
    done: saved.due[key] === row.support,
    support: row,
  }
}

/** All of them, done ones too: by when, then by level. Stories arrive newest first and stay so. */
export function todos(stories: Story[], tools: Map<string, Tool>, chosen: Map<string, string>, saved: Saved): Todo[] {
  const mine = stories.filter(s => s.tools.some(t => chosen.has(t)) && level(s) < 4).sort((a, b) => level(a) - level(b))
  return [
    ...mine.map(s => storyTodo(s, tools, chosen, saved)),
    ...supportRows(chosen, tools).filter(isDue).map(r => supportTodo(r, saved)),
  ].sort((a, b) => a.ring - b.ring)
}
