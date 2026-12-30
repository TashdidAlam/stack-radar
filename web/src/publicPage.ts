// The public link (docs/spec.md, rules 68 to 73): no server behind it, only data.json, which
// a scheduled run writes. What the server says about "now" grows old here, so it is checked
// again against the clock of the browser.
import type { Cve, Data, Provider, Status, Story, Urgency } from './api'
import { LEVELS } from './saved'

export const PUBLIC = import.meta.env.VITE_PUBLIC === '1'

/** What the public page doesn't read, because the terms don't allow it or were not read. */
export interface LeftOut {
  news: string[]
  notices: string[]
  status: Pick<Provider, 'id' | 'name' | 'page' | 'tools'>[]
}
interface File {
  exported_at: string
  status: Status
  stories: Data['stories']
  tools: Data['tools']
  posts: NonNullable<Data['posts']>
  providers: Provider[]
  notices: NonNullable<Data['notices']>
  left_out: LeftOut
}

const HOUR = 36e5
/** The run starts every 3 hours and GitHub often starts it late. */
const NEWS_OLD = 6 * HOUR
const STATUS_OLD = 4 * HOUR
/** "Attackers don't use it" needs a CISA list read in the last 48 hours (rule 20). */
const CISA_OLD = 48 * HOUR

const olderThan = (time: string | null | undefined, limit: number, now: number) =>
  !time || !(now - Date.parse(time) <= limit)

const notChecked = (cve: Cve): Cve =>
  cve.exploited === 'no'
    ? { ...cve, exploited: 'unknown', urgency: cve.urgency === 'lower' ? 'unknown' : cve.urgency }
    : cve

function doubted(story: Story): Story {
  const cves = story.cves.map(notChecked)
  if (!cves.length || story.urgency === 'news') return story
  const urgency = cves.map(c => c.urgency as Urgency).sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b))[0]
  return { ...story, cves, urgency }
}

export function age(file: File, now: number): Data {
  const { status, left_out: leftOut } = file
  const cisa = status.sources.find(s => s.id === 'cisa')
  const stories = olderThan(cisa?.last_success_at, CISA_OLD, now) ? file.stories.map(doubted) : file.stories
  const providers: Provider[] = [
    ...file.providers.map(p => {
      const current = p.current && !olderThan(p.checked_at, STATUS_OLD, now)
      return { ...p, current, state: p.state === 'ok' && !current ? 'unknown' as const : p.state }
    }),
    ...leftOut.status.map(p => ({ ...p, state: 'unknown' as const, checked_at: null, current: false, incidents: [], left_out: true })),
  ]
  return {
    status: { ...status, out_of_date: status.out_of_date || olderThan(status.last_update_at, NEWS_OLD, now) },
    stories,
    tools: file.tools,
    posts: file.posts,
    providers: providers.sort((a, b) => a.name.localeCompare(b.name)),
    notices: file.notices,
    leftOut,
  }
}

export async function loadPublic(): Promise<Data> {
  // "no-cache" asks the server every time, and gets a short "not changed" for the same file.
  const response = await fetch('data.json', { cache: 'no-cache', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`data.json: ${response.status}`)
  const file = (await response.json()) as File
  if (![file?.stories, file?.tools, file?.posts, file?.providers, file?.notices, file?.status?.sources].every(Array.isArray)) {
    throw new Error('data.json: not the expected file')
  }
  return age(file, Date.now())
}
