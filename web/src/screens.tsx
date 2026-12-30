// News.
import type { Story } from './api'
import { Legend, NewsRow, Sources } from './parts'
import { hiddenNote } from './noise'
import { storyTodo } from './todo'
import { Gaps, missing, why, type Freshness, type Lists } from './today'
import { TOPICS, cap, count, dayName, type Filter } from './words'

export interface View {
  topic: Filter
  mine: boolean
  shown: number
}

interface NewsProps {
  view: View
  setView: (view: View) => void
  announce: (text: string) => void
  onMute: (id: string, name: string) => void
}

export function News(props: Lists & Freshness & NewsProps) {
  const { stories, tools, chosen, saved, selected, read, onOpen, onDone, status, view, setView, announce, hidden, onMute } = props
  const inView = (v: View) =>
    stories.filter(s => (v.topic === 'all' || s.topics.includes(v.topic)) && (!v.mine || s.tools.some(t => chosen.has(t))))
  const news = inView(view)
  const choose = (next: View) => {
    setView({ ...next, shown: 50 })
    announce(count(inView(next).length, 'story', 'stories'))
  }
  const days: [string, Story[]][] = []
  for (const s of news.slice(0, view.shown)) {
    const name = cap(dayName(s.latest_at))
    if (days.at(-1)?.[0] !== name) days.push([name, []])
    days.at(-1)![1].push(s)
  }
  const left = news.length - view.shown
  const noun = view.topic === 'all' ? 'stories' : `${view.topic === 'ai' ? 'AI' : view.topic} stories`

  return (
    <>
      <div className="head">
        <h1 tabIndex={-1}>News</h1>
        <p>What happened in the last 14 days.</p>
      </div>
      <Gaps {...props} />
      <div className="bar">
        <div className="seg" role="group" aria-label="Filter by topic">
          {(Object.keys(TOPICS) as Filter[]).map(id => (
            <button key={id} type="button" aria-pressed={id === view.topic} onClick={() => choose({ ...view, topic: id })}>{TOPICS[id]}</button>
          ))}
        </div>
        {chosen.size > 0 && (
          <div className="seg">
            <button type="button" aria-pressed={view.mine} onClick={() => choose({ ...view, mine: !view.mine })}>Your tools only</button>
          </div>
        )}
        <p>{count(news.length, 'story', 'stories')}</p>
      </div>
      <div className="news-part">
        {days.map(([name, group]) => (
          <section key={name} className="group">
            <h2>{name}</h2>
            <ul className="news">
              {group.map(s => (
                <NewsRow key={s.id} story={s} why={why(s, tools, chosen)} read={read.has(s.id)}
                  todo={s.tools.some(t => chosen.has(t)) ? storyTodo(s, tools, chosen, saved) : undefined}
                  selected={selected} onOpen={onOpen} onDone={onDone} />
              ))}
            </ul>
          </section>
        ))}
        {!news.length && (
          <p className="empty">
            {missing(props).length ? `No ${noun} yet, but not everything was checked.` : `No ${noun} in the last 14 days.`}
          </p>
        )}
        {hiddenNote(hidden) && <p className="note">{hiddenNote(hidden)}</p>}
        {left > 0 && <button type="button" className="more" onClick={() => setView({ ...view, shown: view.shown + 50 })}>Show {Math.min(50, left)} more</button>}
      </div>
      <Legend />
      {status && <Sources sources={status.sources.filter(s => s.kind === 'news' || s.kind === 'facts')} muted={saved.muted} onMute={onMute} />}
    </>
  )
}
