import { useState } from 'react'
import { flushSync } from 'react-dom'
import type { Data, Story, Tool } from './api'
import { Card, Legend, Sources, go } from './parts'
import { canSave, change, isDone, markOf, type Saved } from './saved'
import {
  TOPICS, answer, cap, count, dayName, gaps, isDue, level, list, supportClass, supportDate, supportLabel, supportRows,
  trouble, type Filter,
} from './words'

/** What the reader opened on this screen. Kept while another screen is shown. */
export interface View {
  topic: Filter
  shown: number
  allAffecting: boolean
  doneOpen: boolean
}

interface Props {
  data: Data
  tools: Map<string, Tool>
  chosen: Map<string, string>
  saved: Saved
  setSaved: (saved: Saved) => void
  view: View
  setView: (view: View) => void
  retry: () => void
  announce: (text: string) => void
  day: string
}

/** Puts the focus on the first link of a card that just appeared. */
const focusCard = (list: string, index: number) =>
  document.querySelectorAll(`${list} article`)[index]?.querySelector<HTMLElement>('a')?.focus()

export function News({ data, tools, chosen, saved, setSaved, view, setView, retry, announce, day }: Props) {
  const { status, stories } = data
  // One function for all cards and all renders, so that an unchanged card is not drawn again.
  const [toggle] = useState(() => (story: Story, button: HTMLButtonElement) => {
    const li = button.closest('li')!
    const next = (li.nextElementSibling ?? li.previousElementSibling)?.querySelector<HTMLElement>('.done')
    let marked = false
    flushSync(() => {
      setSaved(
        change(now => {
          const marks = { ...now.done }
          marked = !isDone(story, marks[story.id])
          if (marked) marks[story.id] = markOf(story)
          else delete marks[story.id]
          return { ...now, done: marks }
        }),
      )
    })
    announce(marked ? 'Marked as done' : 'Marked as not done')
    const target = marked
      ? (next ?? document.querySelector<HTMLElement>('.group summary'))
      : // It may come back below the first five, then the button that shows it gets the focus.
        (document.querySelector<HTMLElement>(`[data-done="${CSS.escape(story.id)}"]`) ??
          document.querySelector<HTMLElement>('.affects > .more'))
    target?.focus()
  })

  const own = (s: Story) => s.tools.filter(t => chosen.has(t))
  // The stories arrive newest first, and sort() keeps that order within a level (rule 22).
  const affecting = stories.filter(s => own(s).length).sort((a, b) => level(a) - level(b))
  const done = new Set(affecting.filter(s => isDone(s, saved.done[s.id])).map(s => s.id))
  const open = affecting.filter(s => !done.has(s.id))
  const urgent = open.filter(s => level(s) < 4)
  const plain = open.filter(s => level(s) === 4)
  const visible = [...urgent, ...(view.allAffecting ? plain : plain.slice(0, 5))]

  const about = (s: Story) => {
    const mine = own(s)
    if (mine.length) return `Your tools: ${list(mine.map(id => tools.get(id)!.name))}`
    const names = s.tools.flatMap(id => tools.get(id)?.name ?? [])
    return names.length ? `About ${list(names)}` : ''
  }
  const card = (s: Story, props: { short?: boolean; onDone?: typeof toggle }) => (
    <Card key={s.id} story={s} about={about(s)} own={own(s).length > 0} done={done.has(s.id)} day={day} {...props} />
  )

  const a = answer({ chosen, tools, status, open, done: done.size })
  const missing = gaps(status)
  const due = supportRows(chosen, tools).filter(isDue)
  const badFacts = status?.sources.filter(s => s.kind === 'facts' && s.state !== 'ok') ?? []
  const reasons = (
    <>
      <ul className="reasons">{missing.map(m => <li key={m}>{m}</li>)}</ul>
      {!status && <button type="button" onClick={retry}>Try again</button>}
    </>
  )

  const inTopic = (topic: Filter) => (topic === 'all' ? stories : stories.filter(s => s.topics.includes(topic)))
  const news = inTopic(view.topic)
  const days: [string, Story[]][] = []
  for (const s of news.slice(0, view.shown)) {
    const name = cap(dayName(s.latest_at))
    if (days.at(-1)?.[0] !== name) days.push([name, []])
    days.at(-1)![1].push(s)
  }
  const left = news.length - view.shown
  const noun = view.topic === 'all' ? 'stories' : `${view.topic === 'ai' ? 'AI' : view.topic} stories`

  const setTopic = (topic: Filter) => {
    setView({ ...view, topic, shown: 50 })
    announce(count(inTopic(topic).length, 'story', 'stories'))
  }
  const more = () => {
    flushSync(() => setView({ ...view, shown: view.shown + 50 }))
    focusCard('#list', view.shown)
  }
  const rest = () => {
    flushSync(() => setView({ ...view, allAffecting: true }))
    focusCard('#affects', visible.length)
  }

  return (
    <>
      <section className={`answer ${a.cls}`}>
        <h1 tabIndex={-1}>{a.title}</h1>
        {a.reasons && reasons}
        {a.text && <p>{a.text}</p>}
        {a.choose && <a className="button" href={go('tools')}>Choose tools</a>}
      </section>
      {missing.length > 0 && !a.reasons && <div className="gaps"><p><b>Not everything was checked</b></p>{reasons}</div>}
      {badFacts.length > 0 && (
        <div className="gaps"><p><b>Some facts may be old or missing.</b> {badFacts.map(trouble).join('. ')}.</p></div>
      )}
      <div className="news">
        {affecting.length > 0 && (
          <section className="affects">
            <div className="headrow"><h2>Affects you</h2><span className="small soft">Most urgent first</span></div>
            <ul id="affects">{visible.map(s => card(s, { onDone: toggle }))}</ul>
            {visible.length < open.length && (
              <button className="more" type="button" onClick={rest}>
                Show {open.length - visible.length} more about your tools
              </button>
            )}
            {done.size > 0 && (
              <details className="group" open={view.doneOpen}>
                <summary onClick={e => { e.preventDefault(); setView({ ...view, doneOpen: !view.doneOpen }) }}>
                  Done ({done.size})
                </summary>
                {!canSave() && <p className="small">Your browser doesn't let us save. The marks last until you close this tab.</p>}
                {/* Closed, the group holds no cards: they would only cost time. */}
                <ul>{view.doneOpen && affecting.filter(s => done.has(s.id)).map(s => card(s, { onDone: toggle }))}</ul>
              </details>
            )}
          </section>
        )}
        {chosen.size > 0 && (
          <div className="side">
            {due.length > 0 && (
              <section>
                <h2>Support</h2>
                <ul>
                  {due.map(r => (
                    <li key={r.id}>
                      <b>{r.name} {r.version}</b><br />
                      <span className={`label ${supportClass(r.support)}`}>{supportLabel(r)}</span><br />
                      <span className="small">{supportDate(r)}</span>
                    </li>
                  ))}
                </ul>
                <p><a href={go('support')}>All support dates</a></p>
              </section>
            )}
            <section>
              <h2>Your tools</h2>
              <p>{list([...chosen.keys()].map(id => tools.get(id)!.name))}</p>
              <p><a href={go('tools')}>Change tools</a></p>
            </section>
          </div>
        )}
        <section className="latest">
          <div className="headrow">
            <h2>Latest news</h2>
            <div className="filter" role="group" aria-label="Filter the latest news by topic">
              {(Object.keys(TOPICS) as Filter[]).map(id => (
                <button key={id} type="button" aria-pressed={id === view.topic} onClick={() => setTopic(id)}>{TOPICS[id]}</button>
              ))}
            </div>
          </div>
          <div id="list">
            {days.map(([name, group]) => (
              <div key={name}>
                <h3 className="day">{name}</h3>
                <ul>{group.map(s => card(s, { short: true }))}</ul>
              </div>
            ))}
            {!news.length && <p>{missing.length ? `No ${noun} yet, but not everything was checked.` : `No ${noun} in the last 14 days.`}</p>}
            {left > 0 && <button className="more" type="button" onClick={more}>Show {Math.min(50, left)} more</button>}
          </div>
        </section>
        <div className="latest">
          <Legend />
          {status && <Sources sources={status.sources} />}
        </div>
      </div>
    </>
  )
}

