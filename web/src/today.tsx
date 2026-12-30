// Today: the list on the left, sorted by when, the radar on the right, and what is new below.
import { useState } from 'react'
import type { Provider, Status, Story, Tool } from './api'
import type { LeftOut } from './publicPage'
import { Icon, NewsRow, TodoRow, go, type RowActions } from './parts'
import { PUBLIC } from './publicPage'
import { Radar } from './radar'
import { canSave, type Saved } from './saved'
import { RINGS, storyTodo, todos, toolNames, type Todo } from './todo'
import { hiddenNote, type Hidden } from './noise'
import { count, current, gaps, kindOf, level, list, mineProviders, statusGaps, supportRows, today, when } from './words'

export interface Lists extends RowActions {
  stories: Story[]
  tools: Map<string, Tool>
  chosen: Map<string, string>
  saved: Saved
  /** Null if the status pages could not be loaded. */
  providers: Provider[] | null
  read: Set<string>
  /** What the rules against noise took out of `stories`. */
  hidden: Hidden
}

export interface Freshness {
  status: Status | null
  /** Set if the last update failed: since when the page shows what it has. */
  stale: number | null
  retry: () => void
  /** Only on the public page: what it doesn't read. */
  leftOut?: LeftOut
}

/** What was not checked (rule 32). Never empty if the last update failed. */
export function missing({ status, stale }: Pick<Freshness, 'status' | 'stale'>): string[] {
  const out = gaps(status)
  if (stale !== null) out.unshift(`The last update failed. The page shows what it had ${when(new Date(stale).toISOString())}.`)
  return out
}

export function Gaps(props: Freshness & { extra?: string[] }) {
  const out = [...missing(props), ...(props.extra ?? [])]
  // GitHub's advisories are only asked for some holes: not asked yet is no gap.
  const badFacts = props.status?.sources.filter(s => s.kind === 'facts' && s.state !== 'ok' && !(s.id === 'ghsa' && s.state === 'waiting')) ?? []
  return (
    <>
      {out.length > 0 && (
        <div className="gaps">
          <p><b>Not everything was checked</b></p>
          <ul>{out.map(m => <li key={m}>{m}</li>)}</ul>
          {(!props.status || props.stale !== null) && <button type="button" onClick={props.retry}>Try again</button>}
        </div>
      )}
      {badFacts.length > 0 && (
        <div className="gaps">
          <p><b>Some facts may be old or missing.</b> {badFacts.map(s => `${s.name} ${s.state === 'waiting' ? 'was not read yet' : 'could not be read'}`).join('. ')}.</p>
        </div>
      )}
    </>
  )
}

/** The sentence at the top. It says no more than we know (rules 31, 32 and 35). */
function answer(all: Todo[], open: Todo[], putOff: number, chosen: Map<string, string>, incomplete: boolean, mine: number, status: Status | null) {
  const at = (ring: number) => open.filter(t => t.ring === ring).length
  const rest = [at(1) && `${at(1)} more this week`, at(2) && `${at(2)} later`].filter(Boolean).join(', ')
  if (!chosen.size) {
    return { title: 'Choose your tools to see what affects you', text: 'Until then, this page only shows the latest news.' }
  }
  const off = putOff ? `${count(putOff, 'thing is', 'things are')} hidden until tomorrow.` : ''
  if (at(0)) {
    const holes = open.some(t => t.ring === 0 && t.story)
    return {
      title: `${count(at(0), 'thing')} to do now`,
      text: [
        rest && `${rest}.`,
        off,
        holes && 'A story linked to your tools names a hole that attackers use, or a high-risk one. Open it to see if you are affected: the hole may be in another product, or not in your version.',
      ].filter(Boolean).join(' '),
    }
  }
  if (open.length) {
    const unknown = open.some(t => t.shape === 'unknown')
    return {
      title: incomplete ? 'Nothing urgent found so far, but not everything was checked' : 'Nothing to do now',
      text: [rest && `${rest}.`, off, unknown && "Some urgency is unknown. That doesn't mean it is harmless."].filter(Boolean).join(' '),
    }
  }
  if (putOff) {
    return { title: incomplete ? 'Nothing left for today, but not everything was checked' : 'Nothing left for today', text: off }
  }
  if (all.length) {
    return {
      title: incomplete ? 'All stories found for your tools are done, but not everything was checked' : 'All stories about your tools are done',
      text: '',
    }
  }
  if (incomplete) return { title: 'Nothing found for your tools so far, but not everything was checked', text: '' }
  if (mine) return { title: 'Nothing urgent today', text: `${count(mine, 'story', 'stories')} about your tools, none with a security hole.` }
  const feeds = status!.sources.filter(s => s.kind === 'news').length
  return { title: 'Nothing affects your tools', text: `All ${feeds} news sources ${PUBLIC ? 'of this public page ' : ''}were read.` }
}

/** A mute never makes the sentence at the top say more than we know. */
const mutedMine = (n: number) =>
  n ? ` ${count(n, 'story', 'stories')} about your tools ${n === 1 ? 'is' : 'are'} hidden because you muted the website.` : ''

export function why(story: Story, tools: Map<string, Tool>, chosen: Map<string, string>) {
  const own = toolNames(story, tools, chosen)
  return own.length ? `You use ${list(own)}` : kindOf(story)
}

/** Is it me or the cloud? In one line, with the way to the Status page, which phones reach only from here. */
function StatusLine({ providers, chosen }: { providers: Provider[] | null; chosen: Map<string, string> }) {
  const mine = mineProviders(providers ?? [], chosen)
  const down = mine.filter(p => current(p).length)
  const old = mine.filter(p => p.state === 'incident' && !current(p).length)
  const unknown = mine.filter(p => p.state === 'unknown' && !p.left_out)
  const out = mine.filter(p => p.left_out)
  const names = (of: Provider[]) => list(of.map(p => p.name))
  const text = !providers ? 'The status of your providers is unknown.'
    : down.length ? `${names(down)} ${down.length === 1 ? 'reports' : 'report'} an open problem.`
    : old.length ? `${names(old)} ${old.length === 1 ? 'lists' : 'list'} an older problem as open.`
    : unknown.length ? `The status of ${names(unknown)} is unknown.`
    : out.length ? `This page does not check the status of ${names(out)}.`
    : mine.length ? `No open problem at ${names(mine)}.`
    : 'No status page belongs to your tools.'
  const shape = !providers || (!down.length && (unknown.length || out.length)) ? 'unknown' : down.length || old.length ? 'high' : undefined
  return (
    <p className="status-line">
      {shape && <Icon shape={shape} />}
      <span>{text}</span>
      <a href={go('status')}>Status page</a>
    </p>
  )
}

export function Today(props: Lists & Freshness & { since: number; first: boolean }) {
  const { stories, tools, chosen, saved, providers, selected, read, onOpen, onDone, onLater, onSave, status, since, first, hidden } = props
  const [filter, setFilter] = useState<'mine' | 'all'>('mine')
  const [shown, setShown] = useState(50)
  const [doneOpen, setDoneOpen] = useState(false)
  const [laterOpen, setLaterOpen] = useState(false)
  const pick = { selected, kept: saved.kept, onOpen, onDone, onLater, onSave }

  const all = todos(stories, tools, chosen, saved, providers)
  // Stories without a security hole are not things to do, but they can be done too.
  const plain = stories.filter(s => level(s) === 4 && s.tools.some(t => chosen.has(t)))
  const open = all.filter(t => !t.done && !t.later)
  const every = [...all, ...plain.map(s => storyTodo(s, tools, chosen, saved))]
  const done = every.filter(t => t.done)
  const putOff = every.filter(t => t.later)
  const notChecked = statusGaps(providers, chosen)
  const incomplete = missing(props).length + notChecked.length > 0
  const a = answer(all, open, putOff.length, chosen, incomplete, stories.filter(s => s.tools.some(t => chosen.has(t))).length, status)

  // A story is new if nothing about it was here before.
  const fresh = stories.filter(s => Math.min(...s.items.map(i => Date.parse(i.first_seen_at))) > since)
  const mine = !chosen.size ? 'all' : filter
  const news = mine === 'all' ? fresh : fresh.filter(s => s.tools.some(t => chosen.has(t)))
  const unsure = supportRows(chosen, tools).filter(r => r.support === 'unknown')

  return (
    <>
      <div className="head">
        <h1 tabIndex={-1}>{a.title}</h1>
        <p>{today()}. {a.text}{mutedMine(hidden.mine)}</p>
        {!chosen.size && <p><a className="button" href={go('tools')}>Choose tools</a></p>}
      </div>
      {chosen.size > 0
        ? <StatusLine providers={providers} chosen={chosen} />
        // A phone has no Status in its bar: it opens from here (rule 57).
        : <p className="status-line narrow"><a href={go('status')}>Status page</a></p>}
      <Gaps {...props} extra={notChecked} />
      <div className="duo">
        {/* Named, so that "Skip to the list" says where it is and doesn't read every row. */}
        <section id="list" tabIndex={-1} aria-label="Things to do">
          {chosen.size > 0 && RINGS.map((name, ring) => {
            const group = open.filter(t => t.ring === ring)
            return (
              <section className="group" key={name}>
                <h2>{name} <span>{group.length || ''}</span></h2>
                {group.length
                  ? <ul>{group.map(t => <TodoRow key={t.key} todo={t} {...pick} />)}</ul>
                  : <p className="empty">Nothing here.</p>}
              </section>
            )
          })}
          {putOff.length > 0 && (
            <details className="fold done-group later-group" open={laterOpen}>
              <summary onClick={e => { e.preventDefault(); setLaterOpen(!laterOpen) }}>Hidden until tomorrow ({putOff.length})</summary>
              <ul>{laterOpen && putOff.map(t => <TodoRow key={t.key} todo={t} {...pick} />)}</ul>
            </details>
          )}
          {done.length > 0 && (
            <details className="fold done-group" open={doneOpen}>
              <summary onClick={e => { e.preventDefault(); setDoneOpen(!doneOpen) }}>Done ({done.length})</summary>
              {!canSave() && <p className="soft">Your browser doesn't let us save. The marks last until you close this tab.</p>}
              {/* Closed, it holds no rows: they would only cost time. */}
              <ul>{doneOpen && done.map(t => <TodoRow key={t.key} todo={t} {...pick} />)}</ul>
            </details>
          )}
          {unsure.length > 0 && (
            <p className="note">
              Support date unknown for {list(unsure.map(r => `${r.name} ${r.version}`))}. <a href={go('support')}>See versions</a>
            </p>
          )}
        </section>
        <Radar todos={open} selected={selected} onOpen={onOpen} unread={[
          ...([...chosen.keys()].some(id => tools.get(id)!.has_versions && !tools.get(id)!.versions.length) ? [1, 2] : []),
          ...(!providers || mineProviders(providers, chosen).some(p => p.left_out) ? [3] : []),
        ]} />
      </div>

      <section className="news-part">
        <div className="bar">
          <h2>{first ? 'New in the last 24 hours' : 'New since your last visit'}</h2>
          {chosen.size > 0 && (
            <div className="seg" role="group" aria-label="Which stories">
              <button type="button" aria-pressed={mine === 'mine'} onClick={() => { setFilter('mine'); setShown(50) }}>Your tools</button>
              <button type="button" aria-pressed={mine === 'all'} onClick={() => { setFilter('all'); setShown(50) }}>All</button>
            </div>
          )}
          <p>{count(news.length, 'story', 'stories')}</p>
        </div>
        <ul className="news">
          {news.slice(0, shown).map(s => (
            <NewsRow key={s.id} story={s} why={why(s, tools, chosen)} read={read.has(s.id)} fresh {...pick}
              todo={s.tools.some(t => chosen.has(t)) ? storyTodo(s, tools, chosen, saved) : undefined} />
          ))}
        </ul>
        {!news.length && (
          <p className="empty">
            {incomplete ? 'No new stories yet, but not everything was checked.'
              : mine === 'mine' && fresh.length ? 'Nothing new about your tools. Choose All for the other news.'
              : 'Nothing new.'}
          </p>
        )}
        {news.length > shown && (
          <button type="button" className="more" onClick={() => setShown(shown + 50)}>Show {Math.min(50, news.length - shown)} more</button>
        )}
        {hiddenNote(hidden) && <p className="note">{hiddenNote(hidden)}</p>}
        <p className="note"><a href={go('news')}>All news of the last 14 days</a> · <a href={go('week')}>The week as Markdown</a></p>
      </section>
    </>
  )
}
