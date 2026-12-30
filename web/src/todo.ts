// What there is to do: stories about the reader's tools, open problems at their providers,
// support dates that are due and new patches of their versions.
import type { Incident, Provider, Story, Tool } from './api'
import { isDone, isEntryPutOff, isPutOff, type Saved } from './saved'
import {
  LABELS, current, date, isDue, level, list, mineProviders, newPatches, shortDay, supportDate, supportLabel,
  supportRows, when, type Patch, type SupportRow,
} from './words'

export const RINGS = ['Now', 'This week', 'Later']
/** The shape of a level. "plan" is what can wait: a lower risk, a date that is some way off, a patch. */
export type Shape = 'exploited' | 'high' | 'unknown' | 'plan'

export interface Todo {
  /** The story ID, "tool:version" for a support date, or "out:..." and "new:..." for the others. */
  key: string
  /** The sector of the radar: 0 security holes, 1 new versions, 2 end of support, 3 outages. */
  kind: 0 | 1 | 2 | 3
  ring: 0 | 1 | 2
  shape: Shape
  tool: string
  title: string
  why: string
  /** The short word at the end of the row. */
  aside: string
  done: boolean
  /** Hidden until tomorrow. Never done at the same time. */
  later: boolean
  /** What a done mark holds. A support date comes back when this changes. */
  stamp: string
  /** Where `o` leads, for what is not a story. */
  url?: string
  story?: Story
  support?: SupportRow
  patch?: Patch
  outage?: { provider: Provider; incident: Incident }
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
    later: isPutOff(story, saved.later[story.id]),
    stamp: story.urgency,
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
    later: isEntryPutOff(row.support, saved.later[key]),
    stamp: row.support,
    url: 'https://endoflife.date/',
    support: row,
  }
}

function patchTodo(patch: Patch, saved: Saved): Todo {
  const { tool, version } = patch
  const key = `new:${tool.id}:${version.version}:${version.latest}`
  return {
    key,
    kind: 1,
    ring: 2,
    shape: 'plan',
    tool: tool.name,
    title: `Update ${tool.name} ${version.version} to ${version.latest}`,
    why: `A new patch came out on ${date(version.latest_date!)}`,
    aside: shortDay(version.latest_date!),
    done: saved.due[key] === 'patch',
    later: isEntryPutOff('patch', saved.later[key]),
    stamp: 'patch',
    url: version.latest_url ?? 'https://endoflife.date/',
    patch,
  }
}

function outageTodo(
  provider: Provider, incident: Incident, tools: Map<string, Tool>, chosen: Map<string, string>, saved: Saved,
): Todo {
  const key = `out:${provider.id}:${incident.id}`
  const own = provider.tools.flatMap(id => (chosen.has(id) ? (tools.get(id)?.name ?? []) : []))
  return {
    key,
    kind: 3,
    ring: 0,
    shape: 'high',
    tool: provider.name,
    title: `${provider.name}: ${incident.title}`,
    why: `Open problem, you use ${list(own)}`,
    aside: provider.name,
    done: saved.due[key] === 'open',
    later: isEntryPutOff('open', saved.later[key]),
    stamp: 'open',
    url: incident.url,
    outage: { provider, incident },
  }
}

export const outageSince = (incident: Incident) =>
  incident.started_at ? `Since ${when(incident.started_at)}` : `Last news ${when(incident.updated_at)}`

/** All of them, done ones too: by when, then holes, outages, support dates and patches. */
export function todos(
  stories: Story[], tools: Map<string, Tool>, chosen: Map<string, string>, saved: Saved, providers: Provider[] | null,
): Todo[] {
  const mine = stories.filter(s => s.tools.some(t => chosen.has(t)) && level(s) < 4).sort((a, b) => level(a) - level(b))
  return [
    ...mine.map(s => storyTodo(s, tools, chosen, saved)),
    ...mineProviders(providers ?? [], chosen).flatMap(p => current(p).map(i => outageTodo(p, i, tools, chosen, saved))),
    ...supportRows(chosen, tools).filter(isDue).map(r => supportTodo(r, saved)),
    ...newPatches(chosen, tools).map(p => patchTodo(p, saved)),
  ].sort((a, b) => a.ring - b.ring)
}
