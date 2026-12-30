// News, with its search and the saved stories.
import type { Story } from './api'
import { hiddenNote } from './noise'
import { Legend, NewsRow, Out, Sources, go } from './parts'
import { holds, storyText } from './search'
import { storyTodo } from './todo'
import { Gaps, missing, why, type Freshness, type Lists } from './today'
import { TOPICS, cap, count, dayName, list, shortDay, type Filter } from './words'

export interface View {
  topic: Filter
  mine: boolean
  /** Only the saved stories. */
  saved: boolean
  find: string
  shown: number
}
export const FIRST_VIEW: View = { topic: 'all', mine: false, saved: false, find: '', shown: 50 }

interface NewsProps {
  /** All stories of the answer: a saved one is listed also if its website is muted. */
  every: Story[]
  view: View
  setView: (view: View) => void
  announce: (text: string) => void
  onMute: (id: string, name: string) => void
  /** Unsaves a story that is no longer in the news. */
  onForget: (id: string) => void
}

export function News(props: Lists & Freshness & NewsProps) {
  const { stories, every, tools, chosen, saved, selected, read, status, view, setView, announce, hidden, onMute } = props
  const pick = { selected, kept: saved.kept, onOpen: props.onOpen, onDone: props.onDone, onLater: props.onLater, onSave: props.onSave }
  const fits = (v: View) => (s: Story) =>
    (v.topic === 'all' || s.topics.includes(v.topic)) && (!v.mine || s.tools.some(t => chosen.has(t))) &&
    (!v.find.trim() || holds(storyText(s, tools), v.find))

  const byId = new Map(every.map(s => [s.id, s]))
  /** Saved stories that are older than 14 days, or were joined with another one. */
  const goneIn = (v: View) =>
    !v.saved || v.topic !== 'all' ? [] : Object.entries(saved.kept).filter(
      ([id, k]) => !byId.has(id) && (!v.mine || k.tools.some(t => chosen.has(t))) && holds(`${k.headline}\n${k.source}`, v.find),
    )
  const inView = (v: View) =>
    (v.saved ? Object.keys(saved.kept).flatMap(id => byId.get(id) ?? []).sort((a, b) => b.latest_at.localeCompare(a.latest_at)) : stories)
      .filter(fits(v))
  const news = inView(view)
  const gone = goneIn(view)
  const total = news.length + gone.length
  const choose = (next: View) => {
    setView({ ...next, shown: 50 })
    announce(count(inView(next).length + goneIn(next).length, 'story', 'stories'))
  }
  const days: [string, Story[]][] = []
  for (const s of news.slice(0, view.shown)) {
    const name = cap(dayName(s.latest_at))
    if (days.at(-1)?.[0] !== name) days.push([name, []])
    days.at(-1)![1].push(s)
  }
  const left = news.length - view.shown
  const noun = view.topic === 'all' ? 'stories' : `${view.topic === 'ai' ? 'AI' : view.topic} stories`
  const savedCount = Object.keys(saved.kept).length

  return (
    <>
      <div className="head">
        <h1 tabIndex={-1}>News</h1>
        <p>What happened in the last 14 days. <a href={go('week')}>The week as Markdown</a></p>
      </div>
      <Gaps {...props} />
      {/* One row on a wide screen, so that more headlines fit on the first screen. */}
      <div className="finder">
        <div className="find">
          <label htmlFor="search">Search the news</label>
          <input type="search" id="search" name="search" autoComplete="off" spellCheck={false} value={view.find}
            onChange={e => setView({ ...view, find: e.target.value, shown: 50 })} />
        </div>
        <div className="bar">
          <div className="seg" role="group" aria-label="Filter by topic">
            {(Object.keys(TOPICS) as Filter[]).map(id => (
              <button key={id} type="button" aria-pressed={id === view.topic} onClick={() => choose({ ...view, topic: id })}>{TOPICS[id]}</button>
            ))}
          </div>
          <div className="seg">
            {chosen.size > 0 && (
              <button type="button" aria-pressed={view.mine} onClick={() => choose({ ...view, mine: !view.mine })}>Your tools only</button>
            )}
            <button type="button" aria-pressed={view.saved} onClick={() => choose({ ...view, saved: !view.saved })}>Saved ({savedCount})</button>
          </div>
          {/* A screen reader hears the number while the reader types. */}
          <p role="status">{count(total, 'story', 'stories')}</p>
        </div>
      </div>
      <div className="news-part">
        {days.map(([name, group]) => (
          <section key={name} className="group">
            <h2>{name}</h2>
            <ul className="news">
              {group.map(s => (
                <NewsRow key={s.id} story={s} why={why(s, tools, chosen)} read={read.has(s.id)}
                  todo={s.tools.some(t => chosen.has(t)) ? storyTodo(s, tools, chosen, saved) : undefined} {...pick} />
              ))}
            </ul>
          </section>
        ))}
        {gone.length > 0 && (
          <section className="group">
            <h2>Saved, older than the news</h2>
            <ul className="older">
              {gone.map(([id, k]) => (
                <li key={id}>
                  <span>
                    <Out url={k.url}>{k.headline}</Out>
                    <span className="soft">{k.source}, saved {shortDay(k.at)}</span>
                  </span>
                  <button type="button" className="mute" onClick={() => props.onForget(id)}>
                    Unsave<span className="hidden">: {k.headline}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!total && (
          <p className="empty">
            {view.find.trim() ? 'No story has all these words.'
              : view.saved ? (savedCount ? 'No saved story in this view.' : 'No saved stories. Save keeps a story here.')
              : missing(props).length ? `No ${noun} yet, but not everything was checked.` : `No ${noun} in the last 14 days.`}
          </p>
        )}
        {!view.saved && hiddenNote(hidden) && <p className="note">{hiddenNote(hidden)}</p>}
        {left > 0 && <button type="button" className="more" onClick={() => setView({ ...view, shown: view.shown + 50 })}>Show {Math.min(50, left)} more</button>}
      </div>
      <Legend />
      {status && <Sources sources={status.sources.filter(s => s.kind === 'news' || s.kind === 'facts')} muted={saved.muted} onMute={onMute} />}
      {!!props.leftOut?.news.length && (
        <details className="fold">
          <summary>Not read on this public page ({props.leftOut.news.length})</summary>
          <p className="note">Their terms don't allow their headlines here, or could not be read. Stack Radar on your own computer reads them.</p>
          <p className="note" translate="no">{list(props.leftOut.news)}.</p>
        </details>
      )}
    </>
  )
}
