// One tool: its release lines, open problems at its providers and its news (rule 66).
import { useState } from 'react'
import type { Notice, Story, Tool, ToolVersion } from './api'
import { Logo } from './mystack'
import { NewsRow, Out, go } from './parts'
import { storyTodo } from './todo'
import { Gaps, missing, why, type Freshness, type Lists } from './today'
import { cap, count, current, date, supportClass, supportDate, supportLabel, when } from './words'

interface Props {
  /** Undefined: the address names no tool that exists. */
  tool: Tool | undefined
  notices: Notice[] | null
  onChoose: (id: string, on: boolean) => void
}

/** Ended lines beyond the newest few are folded: some tools have dozens. */
const ENDED_SHOWN = 2

function Releases({ tool, mine }: { tool: Tool; mine: string | undefined }) {
  if (!tool.has_versions) return <p className="note">Stack Radar has no version dates for this tool.</p>
  if (!tool.versions.length) return <p className="note">The versions could not be read yet.</p>
  let ended = 0
  const older = new Set(tool.versions.filter(v => v.support === 'ended' && ++ended > ENDED_SHOWN && v.version !== mine))
  const lines = (of: ToolVersion[]) => (
    <ul className="releases">
      {of.map(v => {
        const row = { ...v, id: tool.id, name: tool.name }
        return (
          <li key={v.version} className={v.version === mine ? 'on' : undefined}>
            <div className="v-head">
              <h3>{v.version}</h3>
              <span className={`label ${supportClass(v.support)}`}>{supportLabel(row)}</span>
              {v.version === mine && <span className="soft">The one you use</span>}
            </div>
            <p className="soft">
              {cap(supportDate(row))}.
              {v.latest && ` Newest patch ${v.latest}${v.latest_date ? `, ${date(v.latest_date)}` : ''}.`}
              {v.latest_url && <> <Out url={v.latest_url}>Release notes<span className="hidden"> of {v.latest}</span></Out></>}
            </p>
          </li>
        )
      })}
    </ul>
  )
  return (
    <>
      {lines(tool.versions.filter(v => !older.has(v)))}
      {older.size > 0 && (
        <details className="fold">
          <summary>{count(older.size, 'older version')} without support</summary>
          {lines([...older])}
        </details>
      )}
    </>
  )
}

export function ToolPage(props: Lists & Freshness & Props) {
  const { tool, notices, stories, tools, chosen, saved, providers, selected, read } = props
  const [shown, setShown] = useState(20)
  const pick = { selected, kept: saved.kept, onOpen: props.onOpen, onDone: props.onDone, onLater: props.onLater, onSave: props.onSave }
  if (!tool) {
    return (
      <div className="head">
        <h1 tabIndex={-1}>No tool with this name</h1>
        <p><a href={go('tools')}>All tools Stack Radar knows</a></p>
      </div>
    )
  }
  const news = stories.filter(s => s.tools.includes(tool.id))
  const offs = (notices ?? []).filter(n => n.tools.includes(tool.id))
  const run = (providers ?? []).filter(p => p.tools.includes(tool.id))
  const on = chosen.has(tool.id)
  const rowOf = (s: Story) => (
    <NewsRow key={s.id} story={s} why={why(s, tools, chosen)} read={read.has(s.id)}
      todo={on ? storyTodo(s, tools, chosen, saved) : undefined} {...pick} />
  )

  return (
    <>
      <div className="head tool-head">
        <h1 tabIndex={-1}><Logo tool={tool} /><span translate="no">{tool.name}</span></h1>
        <p>Its versions, the problems of the providers that run it, and its news of the last 14 days.</p>
        <div className="actions">
          <button type="button" onClick={() => props.onChoose(tool.id, !on)}>
            {on ? 'Remove from my tools' : 'Add to my tools'}
          </button>
          {on && tool.has_versions && <a href={go(`tools/${tool.id}`)}>{chosen.get(tool.id) ? 'Change your version' : 'Choose your version'}</a>}
        </div>
      </div>
      <Gaps {...props} />

      <section className="part">
        <h2>News <span className="soft">{count(news.length, 'story', 'stories')}</span></h2>
        <ul className="news">{news.slice(0, shown).map(rowOf)}</ul>
        {!news.length && (
          <p className="empty">
            {missing(props).length ? 'No story names it, but not everything was checked.' : 'No story of the last 14 days names it.'}
          </p>
        )}
        {news.length > shown && (
          <button type="button" className="more" onClick={() => setShown(shown + 20)}>Show {Math.min(20, news.length - shown)} more</button>
        )}
      </section>

      <section className="part">
        <h2>Versions</h2>
        <Releases tool={tool} mine={chosen.get(tool.id) || undefined} />
        {offs.length > 0 && (
          <>
            <h3 className="part-sub">Switched off soon</h3>
            <ul className="notices">
              {offs.slice(0, 20).map(n => (
                <li key={`${n.source_id}-${n.url}-${n.headline}`}>
                  <span className="when">
                    {n.ends_on ? <time dateTime={n.ends_on}>{date(n.ends_on)}</time> : <span className="soft">No day in the headline</span>}
                  </span>
                  <span>
                    <Out url={n.url}>{n.headline}</Out>
                    <span className="soft src">{n.source_name}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {!notices && <p className="note">What gets switched off could not be loaded.</p>}
        {!!props.leftOut?.notices.length && <p className="note">This public page does not read what gets switched off.</p>}
      </section>

      <section className="part">
        <h2>Incidents</h2>
        {!providers ? <p className="note">The status pages could not be loaded.</p>
          : !run.length ? <p className="note">No status page belongs to this tool.</p>
          : (
            <ul className="providers">
              {run.map(p => {
                const listed = [...current(p), ...p.incidents.filter(i => i.state !== 'open' || i.stale)].slice(0, 8)
                return (
                  <li key={p.id} className="provider">
                    <div className="p-head">
                      <h3>{p.name}</h3>
                      <span className="soft">
                        {p.left_out ? 'Not read by this public page'
                          : current(p).length ? 'Open problem'
                          : p.state === 'incident' ? 'Older problem still open'
                          : p.state === 'ok' ? 'No open problem' : 'Unknown'}
                        {p.checked_at && `, read ${when(p.checked_at)}`}
                      </span>
                    </div>
                    {listed.length > 0 && (
                      <ul>
                        {listed.map(i => (
                          <li key={i.id} className={`incident ${i.state === 'open' && !i.stale ? 'is-open' : ''}`}>
                            <Out url={i.url}>{i.title}</Out>
                            <span className="soft">
                              {i.state === 'open' ? 'Open' : i.state === 'planned' ? 'Planned' : 'Resolved'}, last news {when(i.updated_at)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
      </section>
    </>
  )
}
