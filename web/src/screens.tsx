// News, My stack and Versions.
import { useState } from 'react'
import type { Story, Tool } from './api'
import { Legend, NewsRow, Sources, go } from './parts'
import { canSave, change, type Saved } from './saved'
import { storyTodo } from './todo'
import { Gaps, missing, why, type Freshness, type Lists } from './today'
import { TOPICS, cap, count, dayName, list, supportClass, supportDate, supportLabel, supportRows, type Filter } from './words'

export interface View {
  topic: Filter
  mine: boolean
  shown: number
}

export function News(props: Lists & Freshness & { view: View; setView: (view: View) => void; announce: (text: string) => void }) {
  const { stories, tools, chosen, saved, selected, read, onOpen, onDone, status, view, setView, announce } = props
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
        {left > 0 && <button type="button" className="more" onClick={() => setView({ ...view, shown: view.shown + 50 })}>Show {Math.min(50, left)} more</button>}
      </div>
      <Legend />
      {status && <Sources sources={status.sources} />}
    </>
  )
}

interface Choice {
  tools: Map<string, Tool>
  chosen: Map<string, string>
}

export function MyStack({ tools, chosen, setSaved }: Choice & { setSaved: (saved: Saved) => void }) {
  const [find, setFind] = useState('')
  const all = [...tools.values()]
  const wanted = find.trim().toLowerCase()
  const matches = (t: Tool) => t.name.toLowerCase().includes(wanted)
  /** A version, or null to remove the tool. */
  const set = (id: string, version: string | null) =>
    setSaved(
      change(now => {
        const next = { ...now.tools }
        if (version === null) delete next[id]
        else next[id] = version
        return { ...now, tools: next }
      }),
    )
  return (
    <>
      <div className="head">
        <h1 tabIndex={-1}>My stack</h1>
        <p>Choose what you use. The version is only used for support dates. News is shown for every version.</p>
        {canSave() && <p>Your choice stays in this browser and is never sent.</p>}
      </div>
      {!canSave() && (
        <div className="gaps"><p><b>Your browser doesn't let us save the choice.</b> It works until you close this tab.</p></div>
      )}
      <div className="picker">
        <section aria-label="All tools">
          <div className="find">
            <label htmlFor="find">Find a tool</label>
            <input type="search" id="find" name="find" autoComplete="off" value={find} onChange={e => setFind(e.target.value)} />
          </div>
          <ul className="tools">
            {all.map(t => {
              const version = chosen.get(t.id)
              return (
                <li key={t.id} hidden={!matches(t)}>
                  <label className="pick">
                    <input type="checkbox" checked={version !== undefined} onChange={e => set(t.id, e.target.checked ? '' : null)} />
                    <span>{t.name}</span>
                  </label>
                  {version !== undefined && t.has_versions && (
                    !t.versions.length ? (
                      <p className="version">{version && `Version ${version}. `}The versions could not be read yet.</p>
                    ) : (
                      <div className="version">
                        <label htmlFor={`v-${t.id}`}>Version of {t.name}</label>
                        <select id={`v-${t.id}`} value={version} onChange={e => set(t.id, e.target.value)}>
                          <option value="">Not chosen</option>
                          {t.versions.map(v => <option key={v.version}>{v.version}</option>)}
                          {/* A saved version that is no longer in the list stays visible. */}
                          {version && !t.versions.some(v => v.version === version) && <option>{version}</option>}
                        </select>
                      </div>
                    )
                  )}
                </li>
              )
            })}
          </ul>
          {!all.some(matches) && <p className="empty">No tool with this name. Stack Radar knows {all.length} tools.</p>}
        </section>
        <section className="side">
          <h2>{chosen.size ? `${count(chosen.size, 'tool')} chosen` : 'No tools chosen yet'}</h2>
          <ul>
            {[...chosen].map(([id, version]) => (
              <li key={id}>
                {tools.get(id)!.name}{' '}
                {!tools.get(id)!.has_versions ? null : version || <span className="soft">no version chosen</span>}
              </li>
            ))}
          </ul>
          <p><a className="button" href={go('')}>{chosen.size ? 'See what affects you' : 'Go to Today'}</a></p>
        </section>
      </div>
    </>
  )
}

export function Versions({ tools, chosen }: Choice) {
  const title = (
    <div className="head">
      <h1 tabIndex={-1}>Versions</h1>
      <p>
        {chosen.size
          ? 'Support dates of your versions. After the last day of support there are no more security fixes. The dates come from endoflife.date.'
          : 'Choose your tools and their versions to see when support ends.'}
      </p>
      {!chosen.size && <p><a className="button" href={go('tools')}>Choose tools</a></p>}
    </div>
  )
  if (!chosen.size) return title
  const mine = [...chosen.keys()].map(id => tools.get(id)!)
  const ask = mine.filter(t => t.has_versions && !chosen.get(t.id) && t.versions.length)
  const without = mine.filter(t => !t.has_versions)
  return (
    <>
      {title}
      <ul className="support">
        {supportRows(chosen, tools).map(r => (
          <li key={r.id}>
            <b>{r.name} {r.version}</b>
            <span className={`label ${supportClass(r.support)}`}>{supportLabel(r)}</span>
            <span>{cap(tools.get(r.id)!.versions.length ? supportDate(r) : 'the versions could not be read yet')}</span>
          </li>
        ))}
        {ask.map(t => (
          <li key={t.id}>
            <b>{t.name}</b>
            <span className="soft">No version chosen</span>
            <a href={go(`tools/${t.id}`)}>Choose a version<span className="hidden"> of {t.name}</span></a>
          </li>
        ))}
      </ul>
      {without.length > 0 && <p className="note">Without versions: {list(without.map(t => t.name))}.</p>}
      <p className="note"><a href={go('tools')}>Change tools and versions</a></p>
    </>
  )
}
